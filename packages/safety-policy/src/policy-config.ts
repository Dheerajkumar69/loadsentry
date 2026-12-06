export interface PolicyConfig {
  /** Maximum virtual users allowed per test */
  maxVirtualUsers: number;
  /** Maximum requests per second per test */
  maxRequestsPerSecond: number;
  /** Maximum test duration in seconds */
  maxDurationSeconds: number;
  /** Maximum total request budget per test */
  maxTotalRequests: number;
  /** Maximum concurrent active tests across all workers */
  maxConcurrentTests: number;
  /** Allowed URL schemes */
  allowedSchemes: string[];
  /** Allowed destination ports. Empty = only standard ports for scheme */
  allowedPorts: number[];
  /** Allow localhost/private addresses (development mode ONLY) */
  allowPrivateAddresses: boolean;
}

/** Conservative production defaults */
export const DEFAULT_POLICY: PolicyConfig = {
  maxVirtualUsers: 5,
  maxRequestsPerSecond: 5,
  maxDurationSeconds: 60,
  maxTotalRequests: 300,
  maxConcurrentTests: 1,
  allowedSchemes: ['http', 'https'],
  allowedPorts: [80, 443, 8080, 8443, 3000],
  allowPrivateAddresses: false,
};

/**
 * Development-only policy. MUST NOT be used against production targets.
 * Enabled only via explicit ALLOW_PRIVATE_TARGETS=true environment variable.
 */
export const DEVELOPMENT_POLICY: PolicyConfig = {
  ...DEFAULT_POLICY,
  allowPrivateAddresses: true,
  allowedPorts: [...DEFAULT_POLICY.allowedPorts, 4000, 5000, 8000, 9000],
};
