import { isBlockedAddress } from './destination-checker.js';

export interface ValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  hostname?: string;
  error?: string;
  blockedReason?: string;
}

/**
 * Validates a URL for use as a load test target.
 *
 * SECURITY-CRITICAL. Defense-in-depth implementation:
 * 1. Enforce URL length limit (prevent parser DoS)
 * 2. Parse and normalize with the WHATWG URL parser
 * 3. Enforce allowed schemes
 * 4. Reject credentials in URL (user:pass@host)
 * 5. Reject empty or malformed hostnames
 * 6. Reject control characters in hostname
 * 7. Enforce allowed ports
 * 8. Block direct IP literals (IPv4 and IPv6) for private/blocked ranges
 *
 * DNS resolution happens separately at connection time to prevent rebinding.
 */
export function validateTargetUrl(
  rawUrl: string,
  allowedSchemes: string[] = ['http', 'https'],
  allowedPorts: number[] = [80, 443, 8080, 8443],
  allowPrivateAddresses = false,
): ValidationResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'URL must be a non-empty string' };
  }

  const trimmed = rawUrl.trim();

  // Limit URL length to prevent DoS on parser
  if (trimmed.length > 2048) {
    return { valid: false, error: 'URL exceeds maximum allowed length of 2048 characters' };
  }

  // Reject null bytes before parsing
  if (trimmed.includes('\x00')) {
    return { valid: false, error: 'URL contains null bytes' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  // Enforce allowed schemes
  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  if (!allowedSchemes.includes(scheme)) {
    return {
      valid: false,
      error: `URL scheme '${scheme}' is not allowed. Supported: ${allowedSchemes.join(', ')}`,
    };
  }

  // Reject URLs with embedded credentials
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs containing credentials (username or password) are not allowed' };
  }

  // Validate hostname
  const hostname = parsed.hostname;
  if (!hostname) {
    return { valid: false, error: 'URL must have a valid hostname' };
  }

  // Reject hostnames with control characters, whitespace, or unusual bytes
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f\s]/.test(hostname)) {
    return { valid: false, error: 'Hostname contains invalid characters' };
  }

  // Detect IPv6 literal (in brackets)
  const isIpv6Literal = hostname.startsWith('[') && hostname.endsWith(']');
  const ipv6Inner = isIpv6Literal ? hostname.slice(1, -1) : null;

  // Validate port
  const portStr = parsed.port;
  if (portStr) {
    const effectivePort = parseInt(portStr, 10);
    if (isNaN(effectivePort) || effectivePort < 1 || effectivePort > 65535) {
      return { valid: false, error: `Invalid port: ${portStr}` };
    }
    if (allowedPorts.length > 0 && !allowedPorts.includes(effectivePort)) {
      return {
        valid: false,
        error: `Port ${effectivePort} is not allowed. Permitted ports: ${allowedPorts.join(', ')}`,
      };
    }
  }

  // Check for direct IP address (IPv4 or IPv6 literal)
  const isIPv4 = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
  const isDirectIp = isIpv6Literal || isIPv4;

  if (isDirectIp && !allowPrivateAddresses) {
    const ipToCheck = ipv6Inner ?? hostname;
    const blockResult = isBlockedAddress(ipToCheck);
    if (blockResult.blocked) {
      return {
        valid: false,
        ...(blockResult.reason !== undefined ? { blockedReason: blockResult.reason } : {}),
        error: `Destination address is blocked: ${blockResult.reason ?? 'address in reserved range'}`,
      };
    }
  }

  // Produce normalized URL (scheme + hostname + optional port + pathname)
  // Deliberately exclude query string, fragment, credentials
  const normalizedUrl = `${parsed.protocol}//${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}${parsed.pathname}`;

  return {
    valid: true,
    normalizedUrl,
    hostname,
  };
}

/**
 * Validate a redirect destination against the original authorized scope.
 * Called during test execution whenever the target issues a redirect.
 * Redirects that escape the authorized hostname or path scope are blocked.
 */
export function validateRedirectUrl(
  redirectUrl: string,
  authorizedHostname: string,
  authorizedPaths: string[],
  allowedSchemes: string[] = ['http', 'https'],
): ValidationResult {
  const baseValidation = validateTargetUrl(redirectUrl, allowedSchemes, [], false);
  if (!baseValidation.valid) return baseValidation;

  let parsed: URL;
  try {
    parsed = new URL(redirectUrl);
  } catch {
    return { valid: false, error: 'Unable to parse redirect URL' };
  }

  // Redirect must stay on the same authorized hostname
  if (parsed.hostname !== authorizedHostname) {
    return {
      valid: false,
      error: `Redirect to '${parsed.hostname}' is not allowed. Authorized hostname: '${authorizedHostname}'`,
    };
  }

  // Redirect path must be within authorized paths
  if (!validatePathScope(parsed.pathname, authorizedPaths)) {
    return {
      valid: false,
      error: `Redirect path '${parsed.pathname}' is outside the authorized scope`,
    };
  }

  return {
    valid: true,
    ...(baseValidation.normalizedUrl !== undefined ? { normalizedUrl: baseValidation.normalizedUrl } : {}),
    hostname: parsed.hostname,
  };
}

/**
 * Check whether a path is within the authorized path scope for a target.
 * Paths must start with one of the authorized prefixes.
 */
export function validatePathScope(path: string, authorizedPaths: string[]): boolean {
  if (!path || !path.startsWith('/')) return false;
  if (authorizedPaths.length === 0) return false;

  return authorizedPaths.some(authorizedPath => {
    // Exact match
    if (path === authorizedPath) return true;
    // Prefix match — ensure we don't match /apikey when scope is /api
    const prefix = authorizedPath.endsWith('/') ? authorizedPath : `${authorizedPath}/`;
    return path.startsWith(prefix);
  });
}
