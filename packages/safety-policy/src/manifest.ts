import crypto from 'node:crypto';

export interface RunManifestPayload {
  runId: string;
  targetId: string;
  effectiveConfig: Record<string, unknown>;
  effectiveLimits: Record<string, unknown>;
}

/**
 * Produces deterministic JSON serialization with recursively sorted object keys.
 * Required because PostgreSQL `jsonb` columns do not preserve object key order.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeJson(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Computes an HMAC-SHA256 signature over the canonical run manifest.
 */
export function signRunManifest(payload: RunManifestPayload, secret: string): string {
  const canonical = canonicalizeJson({
    runId: payload.runId,
    targetId: payload.targetId,
    effectiveConfig: payload.effectiveConfig,
    effectiveLimits: payload.effectiveLimits,
  });
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

/**
 * Verifies an HMAC-SHA256 manifest signature using constant-time comparison.
 */
export function verifyRunManifest(
  payload: RunManifestPayload,
  signature: string | null | undefined,
  secret: string
): boolean {
  if (!signature || typeof signature !== 'string') {
    return false;
  }
  const expected = signRunManifest(payload, secret);
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
