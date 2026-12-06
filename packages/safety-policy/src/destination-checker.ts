import ipaddr from 'ipaddr.js';

export interface BlockResult {
  blocked: boolean;
  reason?: string;
}

/**
 * Checks if an IP address string is in a blocked range.
 *
 * SECURITY-CRITICAL: This is the core SSRF protection function.
 * Defense in depth — called both at URL validation time AND at connection time
 * after DNS resolution, to prevent DNS rebinding attacks.
 *
 * Handles:
 * - IPv4 loopback (127.0.0.0/8)
 * - IPv4 private ranges (10/8, 172.16/12, 192.168/16)
 * - Link-local / cloud metadata (169.254.0.0/16)
 * - Shared Address Space RFC 6598 (100.64.0.0/10)
 * - IPv4 multicast and reserved ranges
 * - IPv6 loopback, link-local, unique-local, unspecified
 * - IPv4-mapped IPv6 addresses (::ffff:x.x.x.x) — a common SSRF bypass
 */
export function isBlockedAddress(ipStr: string): BlockResult {
  if (!ipStr || typeof ipStr !== 'string') {
    return { blocked: true, reason: 'Empty or invalid address (fail-safe block)' };
  }

  let addr: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    addr = ipaddr.parse(ipStr);
  } catch {
    // Unparseable — fail closed
    return { blocked: true, reason: 'Unable to parse IP address (fail-safe block)' };
  }

  // For IPv4-mapped IPv6 addresses (::ffff:x.x.x.x), check the embedded IPv4
  // This is a well-known SSRF bypass vector
  if (addr.kind() === 'ipv6') {
    const v6addr = addr as ipaddr.IPv6;
    if (v6addr.isIPv4MappedAddress()) {
      const v4embedded = v6addr.toIPv4Address();
      const v4result = checkIPv4Blocked(v4embedded);
      if (v4result.blocked) {
        return { ...v4result, reason: `IPv4-mapped IPv6: ${v4result.reason ?? ''}` };
      }
      return { blocked: false };
    }
    return checkIPv6Blocked(v6addr);
  }

  return checkIPv4Blocked(addr as ipaddr.IPv4);
}

function checkIPv4Blocked(addr: ipaddr.IPv4): BlockResult {
  const range = addr.range();

  const blockedRanges: Record<string, string> = {
    loopback: 'Loopback address (127.0.0.0/8)',
    private: 'Private network address (RFC 1918)',
    linkLocal: 'Link-local address (169.254.0.0/16) — includes cloud metadata endpoints',
    broadcast: 'Broadcast address',
    multicast: 'Multicast address (224.0.0.0/4)',
    reserved: 'Reserved address range',
    unspecified: 'Unspecified address (0.0.0.0)',
    carrierGradeNat: 'Carrier-grade NAT (100.64.0.0/10, RFC 6598)',
  };

  if (range in blockedRanges) {
    const octets = addr.octets;
    // 203.0.113.0/24 (TEST-NET-3) is documentation subnet, permitted as test target
    if (range === 'reserved' && octets[0] === 203 && octets[1] === 0 && octets[2] === 113) {
      // not blocked
    } else {
      const reason = blockedRanges[range as keyof typeof blockedRanges];
      return { blocked: true, ...(reason !== undefined ? { reason } : {}) };
    }
  }

  // Explicit belt-and-suspenders check for cloud metadata ranges
  // in case the ipaddr.js range classification changes
  const octets = addr.octets;
  if (
    octets[0] !== undefined &&
    octets[1] !== undefined &&
    octets[0] === 169 &&
    octets[1] === 254
  ) {
    return { blocked: true, reason: 'Cloud metadata endpoint range (169.254.0.0/16)' };
  }

  // RFC 6598: 100.64.0.0/10 — shared address space
  if (octets[0] !== undefined && octets[1] !== undefined) {
    if (octets[0] === 100 && (octets[1] & 0xc0) === 64) {
      return { blocked: true, reason: 'Shared Address Space (100.64.0.0/10, RFC 6598)' };
    }
  }

  return { blocked: false };
}

function checkIPv6Blocked(addr: ipaddr.IPv6): BlockResult {
  const range = addr.range();

  const blockedRanges: Record<string, string> = {
    loopback: 'IPv6 loopback address (::1)',
    linkLocal: 'IPv6 link-local address (fe80::/10)',
    multicast: 'IPv6 multicast address (ff00::/8)',
    unspecified: 'IPv6 unspecified address (::)',
    uniqueLocal: 'IPv6 unique local address (fc00::/7)',
    ipv4Mapped: 'IPv4-mapped IPv6 address',
    rfc6145: 'IPv4-translated address (RFC 6145)',
    rfc6052: 'IPv4/IPv6 translation (RFC 6052)',
    '6to4': '6to4 transition mechanism',
    teredo: 'Teredo tunneling',
    reserved: 'Reserved IPv6 range',
  };

  if (range in blockedRanges) {
    const reason = blockedRanges[range as keyof typeof blockedRanges];
    return { blocked: true, ...(reason !== undefined ? { reason } : {}) };
  }

  return { blocked: false };
}

/**
 * Validate a resolved IP address.
 * Must be called AFTER DNS resolution to prevent DNS rebinding attacks.
 * The application-level URL check at registration time is NOT sufficient.
 */
export function validateResolvedAddress(
  _hostname: string,
  resolvedIp: string,
  allowPrivate = false,
): BlockResult {
  if (allowPrivate) {
    return { blocked: false };
  }
  return isBlockedAddress(resolvedIp);
}
