import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateK6Script } from '../k6-script-generator.js';
import {
  parseMetricLine,
  calculatePercentile,
  MetricAggregator,
} from '../metrics-parser.js';
import { evaluateCircuitBreakers } from '../circuit-breaker.js';
import { generateRunReport } from '../report-generator.js';
import { generateUlid } from '../id.js';

describe('ULID Generator', () => {
  it('generates 26-char valid ULID strings', () => {
    const id1 = generateUlid();
    const id2 = generateUlid();
    assert.equal(id1.length, 26);
    assert.equal(id2.length, 26);
    assert.notEqual(id1, id2);
    assert.match(id1, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

describe('k6 Script Generator', () => {
  it('generates a smoke test script without direct URL interpolation', () => {
    const script = generateK6Script({
      targetUrl: 'http://example.com/api',
      method: 'GET',
      profileType: 'smoke',
      ratePerSecond: 1,
      durationSeconds: 30,
      maxVUs: 2,
      expectedStatus: 200,
      thresholds: {
        p95_latency_ms: 500,
        p99_latency_ms: 1000,
        max_error_rate: 0.01,
      },
    });

    assert.ok(script.includes('const targetUrl = __ENV.TARGET_URL;'));
    assert.ok(script.includes('__ENV.MAX_ITERATIONS'));
    assert.ok(script.includes('exec.scenario.iterationInTest >= maxIterations'));
    assert.ok(script.includes('redirects: 0'));
    assert.ok(script.includes('smoke_scenario'));
    // Crucial: The targetUrl string itself must NOT be hardcoded in script body
    assert.ok(!script.includes('http://example.com/api'));
  });

  it('generates a gradual_load script with stages', () => {
    const script = generateK6Script({
      targetUrl: 'http://example.com/api',
      method: 'GET',
      profileType: 'gradual_load',
      ratePerSecond: 10,
      durationSeconds: 60,
      maxVUs: 10,
      expectedStatus: 200,
      stages: [
        { duration: '10s', target: 5 },
        { duration: '30s', target: 10 },
        { duration: '20s', target: 0 },
      ],
      thresholds: {
        p95_latency_ms: 1000,
        p99_latency_ms: 2000,
        max_error_rate: 0.05,
      },
    });

    assert.ok(script.includes('gradual_scenario'));
    assert.ok(script.includes('ramping-arrival-rate'));
    assert.ok(script.includes('"target": 10'));
  });
});

describe('Metrics Parser & Percentiles', () => {
  it('calculates percentiles correctly', () => {
    const latencies = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    assert.equal(calculatePercentile(latencies, 50), 55);
    assert.equal(calculatePercentile(latencies, 0), 10);
    assert.equal(calculatePercentile(latencies, 100), 100);
    assert.equal(calculatePercentile([], 50), 0);
  });

  it('parses k6 JSON metric lines', () => {
    const line = JSON.stringify({
      type: 'Point',
      data: {
        time: '2026-10-13T06:20:00.000Z',
        value: 145.2,
        tags: { status: '200', expected_status: '200' },
      },
      metric: 'http_req_duration',
    });

    const parsed = parseMetricLine(line);
    assert.ok(parsed !== null);
    assert.equal(parsed.metric, 'http_req_duration');
    assert.equal(parsed.value, 145.2);
    assert.equal(parsed.tags['status'], '200');
  });

  it('aggregates metric points into buckets', () => {
    const aggregator = new MetricAggregator(5000);
    const now = new Date('2026-10-13T06:20:00.000Z');

    // Add request duration
    aggregator.addEvent({
      timestamp: now,
      metric: 'http_req_duration',
      value: 120,
      tags: {},
    });

    // Add request count
    aggregator.addEvent({
      timestamp: now,
      metric: 'http_reqs',
      value: 1,
      tags: { status: '200' },
    });

    // Flush
    const bucket = aggregator.flushCurrentBucket(new Date('2026-10-13T06:20:05.000Z'));
    assert.ok(bucket !== null);
    assert.equal(bucket.totalRequests, 1);
    assert.equal(bucket.statusCodes['200'], 1);
    assert.equal(bucket.p50LatencyMs, 120);
  });
});

describe('Circuit Breaker', () => {
  it('triggers when error rate exceeds threshold with sufficient sample size', () => {
    const result = evaluateCircuitBreakers(
      {
        errorRateThreshold: 0.1, // 10%
        errorRateWindowSeconds: 30,
        latencyThresholdMs: 2000,
        latencyWindowSeconds: 30,
        consecutiveTimeoutLimit: 5,
        maxDurationSeconds: 60,
        maxTotalRequests: 1000,
      },
      {
        totalRequests: 20,
        failedRequests: 5,
        timeouts: 0,
        consecutiveTimeouts: 0,
        recentErrorRate: 0.25, // 25% > 10%
        recentP95LatencyMs: 150,
        elapsedSeconds: 10,
      }
    );

    assert.equal(result.triggered, true);
    assert.equal(result.metric, 'error_rate');
  });

  it('triggers when consecutive timeouts reached', () => {
    const result = evaluateCircuitBreakers(
      {
        errorRateThreshold: 0.5,
        errorRateWindowSeconds: 30,
        latencyThresholdMs: 5000,
        latencyWindowSeconds: 30,
        consecutiveTimeoutLimit: 3,
        maxDurationSeconds: 60,
        maxTotalRequests: 1000,
      },
      {
        totalRequests: 3,
        failedRequests: 3,
        timeouts: 3,
        consecutiveTimeouts: 3,
        recentErrorRate: 1.0,
        recentP95LatencyMs: 5000,
        elapsedSeconds: 15,
      }
    );

    assert.equal(result.triggered, true);
    assert.equal(result.metric, 'consecutive_timeouts');
  });

  it('triggers when total requests budget reached', () => {
    const result = evaluateCircuitBreakers(
      {
        errorRateThreshold: 0.5,
        errorRateWindowSeconds: 30,
        latencyThresholdMs: 5000,
        latencyWindowSeconds: 30,
        consecutiveTimeoutLimit: 10,
        maxDurationSeconds: 60,
        maxTotalRequests: 100,
      },
      {
        totalRequests: 100,
        failedRequests: 0,
        timeouts: 0,
        consecutiveTimeouts: 0,
        recentErrorRate: 0,
        recentP95LatencyMs: 50,
        elapsedSeconds: 20,
      }
    );

    assert.equal(result.triggered, true);
    assert.equal(result.metric, 'total_requests');
  });
});

describe('Report Generator', () => {
  it('generates summary and findings when thresholds fail', () => {
    const report = generateRunReport({
      runId: 'test-run-123',
      targetId: 'target-abc',
      config: {
        targetUrl: 'http://example.com/test',
        method: 'GET',
        profileType: 'fixed_rate',
        ratePerSecond: 10,
        durationSeconds: 30,
        maxVUs: 5,
        expectedStatus: 200,
        thresholds: {
          p95_latency_ms: 100,
          p99_latency_ms: 200,
          max_error_rate: 0.05,
        },
      },
      startedAt: new Date('2026-10-13T06:00:00.000Z'),
      completedAt: new Date('2026-10-13T06:00:30.000Z'),
      buckets: [],
      allLatencies: [50, 150, 250], // p95 will exceed 100ms
      totals: {
        totalRequests: 3,
        successfulRequests: 3,
        failedRequests: 0,
        timeouts: 0,
        bytesReceived: 1500,
        bytesSent: 600,
        statusCodes: { '200': 3 },
      },
      circuitBreakerState: {
        triggered: false,
        reason: null,
        metric: null,
        threshold: null,
        observedValue: null,
        triggeredAt: null,
      },
      stopReason: null,
      wasStopped: false,
    });

    assert.equal(report.outcome, 'fail');
    assert.ok(report.findings.length > 0);
    assert.ok(report.findings.some((f) => f.title.includes('P95 Latency')));
  });
});

describe('Manifest Verification & Lease Sweeper', () => {
  it('executeRun rejects unsigned or tampered manifests before spawning k6', async () => {
    const { executeRun } = await import('../run-executor.js');
    const { signRunManifest } = await import('@loadsentry/safety-policy');
    const pino = (await import('pino')).default;
    const logger = pino({ level: 'silent' });

    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockPool = {
      connect: async () => ({
        query: async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          return { rows: [], rowCount: 1 };
        },
        release: () => {},
      }),
    } as any;

    const secret = 'worker-manifest-secret-at-least-32-chars!';
    const workerConfig = {
      DATABASE_URL: 'postgres://localhost/test',
      JOB_MANIFEST_SECRET: secret,
      WORKER_ID: 'worker-test-1',
      POLL_INTERVAL_MS: 1000,
      K6_BINARY_PATH: '/nonexistent/k6',
      ARTIFACTS_DIR: '/tmp/loadsentry-test-artifacts',
      MAX_ARTIFACT_SIZE_MB: 100,
      MAX_RATE_RPS: 5,
      MAX_VIRTUAL_USERS: 10,
      MAX_DURATION_SECONDS: 180,
      MAX_TOTAL_REQUESTS: 1000,
      MAX_CONCURRENT_TESTS: 1,
      HEARTBEAT_INTERVAL_MS: 5000,
      LEASE_DURATION_MS: 60000,
      GRACEFUL_STOP_TIMEOUT_MS: 5000,
      FORCE_KILL_TIMEOUT_MS: 2000,
      NODE_ENV: 'test' as const,
      LOG_LEVEL: 'error' as const,
    };

    const validSnapshot = {
      targetUrl: 'https://example.com',
      method: 'GET',
      profileType: 'smoke',
      ratePerSecond: 1,
      durationSeconds: 30,
      maxVUs: 2,
    };
    const validLimits = { maxRequestsPerSecond: 5 };
    const sig = signRunManifest(
      {
        runId: 'run-1',
        targetId: 'target-1',
        effectiveConfig: validSnapshot,
        effectiveLimits: validLimits,
      },
      secret
    );

    // Tamper with ratePerSecond after signing
    const tamperedRun = {
      id: 'run-1',
      profileId: 'prof-1',
      profileVersion: 1,
      targetId: 'target-1',
      initiatedBy: 'user-1',
      environment: 'production',
      state: 'starting',
      configSnapshot: { ...validSnapshot, ratePerSecond: 999 },
      effectiveLimits: validLimits,
      manifestSignature: sig,
      startedAt: new Date(),
      createdAt: new Date(),
    };

    const res = await executeRun(mockPool, tamperedRun, workerConfig, logger);
    assert.equal(res.finalState, 'failed');
    assert.equal(res.outcome, 'error');
    assert.equal(res.stopReason, 'Run manifest signature verification failed');
    assert.ok(queries.some((q) => q.sql.includes("SET state = 'failed'")));
  });

  it('sweepExpiredLeases marks expired runs interrupted and stale workers offline', async () => {
    const { sweepExpiredLeases } = await import('../job-claimer.js');
    const pino = (await import('pino')).default;
    const logger = pino({ level: 'silent' });

    const executed: string[] = [];
    const mockPool = {
      connect: async () => ({
        query: async (sql: string) => {
          executed.push(sql);
          if (sql.includes('UPDATE test_runs')) {
            return { rows: [{ id: 'orphan-run-1' }], rowCount: 1 };
          }
          return { rows: [{ id: 'stale-worker-1' }], rowCount: 1 };
        },
        release: () => {},
      }),
    } as any;

    const result = await sweepExpiredLeases(mockPool, 60000, logger);
    assert.equal(result.expiredRuns, 1);
    assert.equal(result.staleWorkers, 1);
    assert.ok(executed[0]?.includes("SET state = 'interrupted'"));
    assert.ok(executed[1]?.includes("SET status = 'offline'"));
  });
});
