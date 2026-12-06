import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateK6Script } from '../k6-script-generator.js';

describe('Phase 4 Worker k6 Script Generator', () => {
  it('generates script supporting multi-method, headers, body, and weighted endpoints via __ENV', () => {
    const script = generateK6Script({
      targetUrl: 'http://localhost:4000/api/items',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
      endpoints: [
        { path: '/api/items', method: 'POST', weight: 0.7, body: '{"ok":true}' },
        { path: '/health', method: 'GET', weight: 0.3 },
      ],
      profileType: 'fixed_rate',
      ratePerSecond: 2,
      durationSeconds: 10,
      maxVUs: 2,
      expectedStatus: 200,
      thresholds: { p95_latency_ms: 1000, p99_latency_ms: 2000, max_error_rate: 0.05 },
    });

    assert.ok(script.includes('__ENV.HTTP_METHOD'));
    assert.ok(script.includes('__ENV.HTTP_HEADERS_JSON'));
    assert.ok(script.includes('__ENV.AUTH_HEADERS_JSON'));
    assert.ok(script.includes('__ENV.ENDPOINTS_JSON'));
    assert.ok(script.includes('http.request(reqMethod, reqUrl, payload, params)'));
    assert.ok(!script.includes('{"ok":true}'), 'Body must not be interpolated directly into k6 JS');
  });
});
