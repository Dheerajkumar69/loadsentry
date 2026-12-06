import net from 'node:net';

export interface NormalizedTarget {
  scheme: 'http' | 'https';
  hostname: string;
  port: number;
  baseUrl: string; // scheme://hostname:port
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalized?: NormalizedTarget;
}

/**
 * Checks if a hostname or IP address resolves to a private, loopback,
 * link-local, or metadata address.
 */
export function isPrivateAddress(hostname: string): boolean {
  if (!hostname || typeof hostname !== 'string') {
    return true;
  }

  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').trim();

  // Hostname aliases for localhost
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }

  // Check if it's an IPv4 address
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = parseInt(ipv4Match[1]!, 10);
    const b = parseInt(ipv4Match[2]!, 10);
    const c = parseInt(ipv4Match[3]!, 10);
    const d = parseInt(ipv4Match[4]!, 10);

    if (a > 255 || b > 255 || c > 255 || d > 255) {
      return true; // Malformed IP - treat as blocked
    }

    // 0.0.0.0/8 (Current network / unspecified)
    if (a === 0) return true;

    // 127.0.0.0/8 (Loopback)
    if (a === 127) return true;

    // 10.0.0.0/8 (RFC 1918 Private)
    if (a === 10) return true;

    // 172.16.0.0/12 (RFC 1918 Private)
    if (a === 172 && b >= 16 && b <= 31) return true;

    // 192.168.0.0/16 (RFC 1918 Private)
    if (a === 192 && b === 168) return true;

    // 169.254.0.0/16 (Link-local & cloud metadata)
    if (a === 169 && b === 254) return true;

    // 100.64.0.0/10 (Carrier-Grade NAT, RFC 6598)
    if (a === 100 && (b & 0xc0) === 64) return true;

    // 224.0.0.0/4 (Multicast)
    if (a >= 224 && a <= 239) return true;

    // 240.0.0.0/4 & 255.255.255.255 (Reserved & Broadcast)
    if (a >= 240) return true;

    return false;
  }

  // Check if it's an IPv6 address
  if (net.isIPv6(host)) {
    // IPv6 Loopback
    if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;

    // IPv6 Unspecified
    if (host === '::' || host === '0:0:0:0:0:0:0:0') return true;

    // IPv4-mapped IPv6 (e.g., ::ffff:192.168.1.1)
    if (host.startsWith('::ffff:')) {
      const embeddedIpv4 = host.slice(7);
      return isPrivateAddress(embeddedIpv4);
    }

    // IPv6 Unique Local (fc00::/7)
    if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;

    // IPv6 Link-Local (fe80::/10)
    if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;

    // IPv6 Multicast (ff00::/8)
    if (/^ff[0-9a-f]{2}:/i.test(host)) return true;

    return false;
  }

  return false;
}

/**
 * Validates and normalizes target URLs per LoadSentry security specifications.
 * Enforces strict RFC conformance and SSRF mitigation.
 */
export function validateAndNormalizeTargetUrl(
  rawUrl: string,
  allowPrivate: boolean,
  environment?: string
): ValidationResult {
  // 1. Parse URL - reject malformed URLs and limits
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'URL must be a non-empty string' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { valid: false, error: 'URL exceeds maximum length of 2048 characters' };
  }

  if (trimmed.includes('\x00')) {
    return { valid: false, error: 'URL contains null bytes' };
  }

  // 4. Reject URLs with fragments (#)
  if (trimmed.includes('#')) {
    return { valid: false, error: 'URL fragments (#) are not allowed' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  // 2. Reject non-http/https schemes
  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return { valid: false, error: `Scheme '${scheme}' is not allowed. Only 'http' and 'https' are supported` };
  }

  // 3. Reject URLs with credentials (user:pass@)
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs containing credentials (username or password) are not allowed' };
  }

  // 4. Secondary fragment check on parsed URL
  if (parsed.hash) {
    return { valid: false, error: 'URL fragments (#) are not allowed' };
  }

  // Hostname validation
  const rawHostname = parsed.hostname;
  if (!rawHostname) {
    return { valid: false, error: 'URL must have a valid hostname' };
  }

  // Reject invalid control characters or whitespace in hostname
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f\s]/.test(rawHostname)) {
    return { valid: false, error: 'Hostname contains invalid characters' };
  }

  const isIpv6Literal = rawHostname.startsWith('[') && rawHostname.endsWith(']');
  const cleanHost = isIpv6Literal ? rawHostname.slice(1, -1) : rawHostname.toLowerCase();

  // 8. Reject cloud metadata service (169.254.169.254 or IPv6/mapped variations) - ALWAYS blocked
  if (
    cleanHost === '169.254.169.254' ||
    cleanHost === '::ffff:169.254.169.254' ||
    cleanHost === 'fd00:ec2::254' ||
    cleanHost.includes('169.254.169.254')
  ) {
    return { valid: false, error: 'Access to cloud metadata service is prohibited' };
  }

  // 9. Reject multicast addresses - ALWAYS blocked
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(cleanHost);
  if (ipv4Match) {
    const firstOctet = parseInt(ipv4Match[1]!, 10);
    if (firstOctet >= 224 && firstOctet <= 239) {
      return { valid: false, error: 'Multicast addresses (224.0.0.0/4) are prohibited' };
    }
    // Also reject broadcast
    if (cleanHost === '255.255.255.255') {
      return { valid: false, error: 'Broadcast address is prohibited' };
    }
    // Also reject 0.0.0.0
    if (cleanHost === '0.0.0.0') {
      return { valid: false, error: 'Unspecified address (0.0.0.0) is prohibited' };
    }
  }

  if (net.isIPv6(cleanHost) && /^ff[0-9a-f]{2}:/i.test(cleanHost)) {
    return { valid: false, error: 'IPv6 multicast addresses (ff00::/8) are prohibited' };
  }

  // 5. Reject loopback IPs (127.x.x.x, ::1, localhost) UNLESS allowPrivate=true
  const isLoopback =
    cleanHost === 'localhost' ||
    cleanHost.endsWith('.localhost') ||
    cleanHost === '::1' ||
    cleanHost === '0:0:0:0:0:0:0:1' ||
    (ipv4Match !== null && parseInt(ipv4Match[1]!, 10) === 127);

  if (isLoopback && !allowPrivate) {
    return { valid: false, error: 'Loopback addresses (127.0.0.0/8, ::1, localhost) are prohibited' };
  }

  // 6. Reject private IPv4 ranges (10.x, 172.16-31.x, 192.168.x) and IPv6 unique-local UNLESS allowPrivate=true
  if (ipv4Match && !allowPrivate) {
    const a = parseInt(ipv4Match[1]!, 10);
    const b = parseInt(ipv4Match[2]!, 10);

    const isRfc1918 =
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && (b & 0xc0) === 64);

    if (isRfc1918) {
      return { valid: false, error: 'Private network addresses (RFC 1918 / RFC 6598) are prohibited' };
    }
  }

  if (net.isIPv6(cleanHost) && /^f[cd][0-9a-f]{2}:/i.test(cleanHost) && !allowPrivate) {
    return { valid: false, error: 'IPv6 unique local addresses (fc00::/7) are prohibited' };
  }

  // 7. Reject link-local (169.254.x.x, fe80::) UNLESS allowPrivate=true
  const isLinkLocal =
    (ipv4Match !== null &&
      parseInt(ipv4Match[1]!, 10) === 169 &&
      parseInt(ipv4Match[2]!, 10) === 254) ||
    (net.isIPv6(cleanHost) && /^fe[89ab][0-9a-f]:/i.test(cleanHost));

  if (isLinkLocal && !allowPrivate) {
    return { valid: false, error: 'Link-local addresses (169.254.0.0/16, fe80::/10) are prohibited' };
  }

  // Port handling
  let effectivePort: number;
  if (parsed.port) {
    const parsedPort = Number(parsed.port);
    // 11. Reject ports 0 and ports > 65535
    if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
      return { valid: false, error: `Invalid port '${parsed.port}': port must be between 1 and 65535` };
    }

    // 10. Reject non-standard ports for scheme
    if (scheme === 'http' && parsedPort === 443) {
      return { valid: false, error: 'Port 443 is reserved for HTTPS and is not allowed for HTTP scheme' };
    }
    if (scheme === 'https' && parsedPort === 80) {
      return { valid: false, error: 'Port 80 is reserved for HTTP and is not allowed for HTTPS scheme' };
    }

    effectivePort = parsedPort;
  } else {
    // 15. Use explicit port: if http default port 80, https default port 443
    effectivePort = scheme === 'https' ? 443 : 80;
  }

  // 12. For production: require https scheme
  if (environment === 'production' && scheme !== 'https') {
    return { valid: false, error: 'Production environment targets must use HTTPS scheme' };
  }

  // 13. Allow http only for development/fixture
  if (scheme === 'http' && environment && environment !== 'development') {
    return { valid: false, error: 'HTTP scheme is only permitted for development and fixture targets' };
  }

  // 14. Normalize: strip path, query, fragment - only keep scheme+host+port
  const baseUrl = `${scheme}://${rawHostname}:${effectivePort}`;

  return {
    valid: true,
    normalized: {
      scheme: scheme as 'http' | 'https',
      hostname: rawHostname,
      port: effectivePort,
      baseUrl,
    },
  };
}

/**
 * Normalizes a target endpoint path and guards against path traversal.
 */
export function normalizePath(rawPath: string): { valid: boolean; path: string; error?: string } {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return { valid: false, path: '', error: 'Path must be a non-empty string' };
  }

  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    return { valid: false, path: '', error: 'Path contains invalid control characters' };
  }

  if (rawPath.includes('?') || rawPath.includes('#')) {
    return { valid: false, path: '', error: 'Path must not contain query parameters or fragments' };
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      return { valid: false, path: '', error: 'Path traversal (..) is not allowed' };
    }
  }

  if (!rawPath.startsWith('/')) {
    return { valid: false, path: '', error: 'Path must start with a forward slash (/)' };
  }

  // Collapse consecutive slashes
  let normalized = rawPath.replace(/\/+/g, '/');

  // Strip trailing slash unless root '/'
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return { valid: true, path: normalized };
}
