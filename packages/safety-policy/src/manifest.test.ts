import { describe, it, expect } from '@jest/globals';
import { signRunManifest, verifyRunManifest, canonicalizeJson } from './manifest.js';

describe('Run Manifest Signing & Verification', () => {
  const secret = 'test-job-manifest-secret-32-chars-minimum!';
  const basePayload = {
    runId: '11111111-1111-1111-1111-111111111111',
    targetId: '22222222-2222-2222-2222-222222222222',
    effectiveConfig: {
      targetUrl: 'https://example.com',
      method: 'GET',
      ratePerSecond: 5,
      thresholds: { p95_latency_ms: 2000, max_error_rate: 0.05 },
    },
    effectiveLimits: {
      maxRequestsPerSecond: 5,
      maxVirtualUsers: 10,
    },
  };

  it('produces identical canonical JSON regardless of object key order', () => {
    const a = canonicalizeJson({ b: 2, a: 1, nested: { y: true, x: false } });
    const b = canonicalizeJson({ nested: { x: false, y: true }, a: 1, b: 2 });
    expect(a).toBe(b);
  });

  it('signs and verifies a valid manifest even after jsonb key reordering', () => {
    const sig = signRunManifest(basePayload, secret);
    const reorderedPayload = {
      ...basePayload,
      effectiveConfig: {
        thresholds: { max_error_rate: 0.05, p95_latency_ms: 2000 },
        ratePerSecond: 5,
        method: 'GET',
        targetUrl: 'https://example.com',
      },
      effectiveLimits: {
        maxVirtualUsers: 10,
        maxRequestsPerSecond: 5,
      },
    };
    expect(verifyRunManifest(reorderedPayload, sig, secret)).toBe(true);
  });

  it('rejects tampered effectiveConfig', () => {
    const sig = signRunManifest(basePayload, secret);
    const tampered = {
      ...basePayload,
      effectiveConfig: { ...basePayload.effectiveConfig, ratePerSecond: 500 },
    };
    expect(verifyRunManifest(tampered, sig, secret)).toBe(false);
  });

  it('rejects unsigned (null/empty) manifests and wrong secrets', () => {
    const sig = signRunManifest(basePayload, secret);
    expect(verifyRunManifest(basePayload, null, secret)).toBe(false);
    expect(verifyRunManifest(basePayload, '', secret)).toBe(false);
    expect(verifyRunManifest(basePayload, sig, 'wrong-secret-0000000000000000000000')).toBe(false);
  });
});
