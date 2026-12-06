import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { runRoutes } from './runs.js';
import { targetRoutes } from './targets.js';
import { settingsRoutes } from './settings.js';
import * as schema from '../db/schema.js';
import { createSessionToken } from '../middleware/auth.js';
import { eq } from 'drizzle-orm';
import type { Config } from '../config.js';

try { process.loadEnvFile?.('.env'); } catch {}
try { process.loadEnvFile?.('../../.env'); } catch {}

describe('Run Routes & Lifecycle Integration Tests', () => {
  let app: FastifyInstance;
  let clientPool: pg.Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let testUser: { id: string; email: string };
  let sessionCookie: string;
  let verifiedTarget: { id: string; baseUrl: string };
  let unverifiedTarget: { id: string; baseUrl: string };
  let defaultProfile: { id: string; version: number };

  const dbUrl = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/loadsentry';

  const testConfig: Config = {
    NODE_ENV: 'test',
    PORT: 3000,
    HOST: '0.0.0.0',
    LOG_LEVEL: 'fatal',
    TRUST_PROXY: false,
    DATABASE_URL: dbUrl,
    SESSION_SECRET: 'test-session-secret-must-be-at-least-32-chars-long!',
    WORKER_SECRET: 'test-worker-secret-must-be-at-least-32-chars-long!',
    JOB_MANIFEST_SECRET: 'test-job-manifest-secret-at-least-32-chars!',
    ALLOW_PRIVATE_TARGETS: true,
    MAX_VIRTUAL_USERS: 10,
    MAX_REQUESTS_PER_SECOND: 5,
    MAX_DURATION_SECONDS: 60,
    MAX_TOTAL_REQUESTS: 300,
    MAX_CONCURRENT_TESTS: 1,
    DASHBOARD_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: false,
    METRICS_RETENTION_DAYS: 30,
    AUDIT_RETENTION_DAYS: 90,
    RETENTION_INTERVAL_HOURS: 24,
  };

  beforeAll(async () => {
    clientPool = new pg.Pool({ connectionString: dbUrl });
    db = drizzle(clientPool, { schema });

    // Create test user
    const [user] = await db
      .insert(schema.users)
      .values({
        email: `test-${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'admin',
      })
      .returning();

    testUser = { id: user!.id, email: user!.email };

    const now = Date.now();
    const token = createSessionToken(
      { userId: testUser.id, email: testUser.email, role: 'admin', iat: now, exp: now + 3600 * 1000 },
      testConfig.SESSION_SECRET
    );
    sessionCookie = `session=${token}`;

    // Get or create smoke profile
    let [profile] = await db
      .select()
      .from(schema.testProfiles)
      .where(eq(schema.testProfiles.profileType, 'smoke'))
      .limit(1);

    if (!profile) {
      const inserted = await db
        .insert(schema.testProfiles)
        .values({
          name: 'Smoke Test',
          profileType: 'smoke',
          description: 'Low-rate sanity check',
          configuration: { ratePerSecond: 1, durationSeconds: 30, maxVUs: 2, expectedStatus: 200 },
          version: 1,
          isBuiltin: true,
        })
        .returning();
      profile = inserted[0]!;
    }
    defaultProfile = { id: profile!.id, version: profile!.version };

    const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    // Create verified production target
    const [vTarget] = await db
      .insert(schema.targets)
      .values({
        userId: testUser.id,
        name: 'Verified Prod Target',
        baseUrl: `https://verified-${runSuffix}.example.com`,
        hostname: `verified-${runSuffix}.example.com`,
        port: 443,
        scheme: 'https',
        environment: 'production',
        verificationStatus: 'verified',
        verifiedAt: new Date(),
      })
      .returning();
    verifiedTarget = { id: vTarget!.id, baseUrl: vTarget!.baseUrl };

    // Create unverified production target
    const [uvTarget] = await db
      .insert(schema.targets)
      .values({
        userId: testUser.id,
        name: 'Unverified Target',
        baseUrl: `https://unverified-${runSuffix}.example.com`,
        hostname: `unverified-${runSuffix}.example.com`,
        port: 443,
        scheme: 'https',
        environment: 'production',
        verificationStatus: 'unverified',
      })
      .returning();
    unverifiedTarget = { id: uvTarget!.id, baseUrl: uvTarget!.baseUrl };

    // Build Fastify App
    app = Fastify({ logger: false });
    await app.register(fastifyCookie, { secret: testConfig.SESSION_SECRET });
    app.decorate('db', db);
    app.decorate('config', testConfig);

    await app.register(targetRoutes, { prefix: '/api/v1/targets' });
    await app.register(runRoutes, { prefix: '/api/v1/runs' });
    await app.register(settingsRoutes, { prefix: '/api/v1/settings' });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await clientPool?.end();
  });

  it('rejects unauthenticated requests to /api/v1/runs', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/runs',
    });
    expect(res.statusCode).toBe(401);
  });

  it('previews a workload and enforces limits', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/runs/preview',
      headers: { cookie: sessionCookie },
      payload: {
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        path: '/fast',
        ratePerSecond: 2,
        durationSeconds: 30,
      },
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.targetId).toBe(verifiedTarget.id);
    expect(data.canLaunch).toBe(true);
    expect(data.maxTotalRequests).toBe(60);
  });

  it('rejects preview execution when target is unverified in production', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/runs/preview',
      headers: { cookie: sessionCookie },
      payload: {
        targetId: unverifiedTarget.id,
        profileId: defaultProfile.id,
      },
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.body);
    expect(data.canLaunch).toBe(false);
    expect(data.warnings.some((w: string) => w.includes('not verified'))).toBe(true);
  });

  it('rejects launching a production run without confirmation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: sessionCookie },
      payload: {
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        confirmProductionRisk: false,
      },
    });

    expect(res.statusCode).toBe(400);
    const data = JSON.parse(res.body);
    expect(data.error.code).toBe('CONFIRMATION_REQUIRED');
  });

  it('successfully queues a verified run with immutable snapshot', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: sessionCookie },
      payload: {
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        path: '/test-endpoint',
        ratePerSecond: 2,
        durationSeconds: 15,
        confirmProductionRisk: true,
      },
    });

    expect(res.statusCode).toBe(201);
    const data = JSON.parse(res.body);
    expect(data.run).toBeDefined();
    expect(data.run.state).toBe('queued');
    expect(data.run.effectiveConfig.path).toBe('/test-endpoint');

    const createdRunId = data.run.id;

    // Fetch the run
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/runs/${createdRunId}`,
      headers: { cookie: sessionCookie },
    });
    expect(getRes.statusCode).toBe(200);
    const getData = JSON.parse(getRes.body);
    expect(getData.run.id).toBe(createdRunId);

    // Stop the queued run
    const stopRes = await app.inject({
      method: 'POST',
      url: `/api/v1/runs/${createdRunId}/stop`,
      headers: { cookie: sessionCookie },
      payload: { reason: 'Cancelled by test suite' },
    });
    expect(stopRes.statusCode).toBe(200);
    const stopData = JSON.parse(stopRes.body);
    expect(stopData.run.state).toBe('aborted');

    // Repeated stop request is idempotent
    const repeatStopRes = await app.inject({
      method: 'POST',
      url: `/api/v1/runs/${createdRunId}/stop`,
      headers: { cookie: sessionCookie },
      payload: { reason: 'Repeat cancellation' },
    });
    expect(repeatStopRes.statusCode).toBe(200);
    expect(JSON.parse(repeatStopRes.body).run.state).toBe('aborted');
  });

  it('generates HTML, CSV, and JSON reports', async () => {
    // Insert a completed run
    const [compRun] = await db
      .insert(schema.testRuns)
      .values({
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        profileVersion: 1,
        createdBy: testUser.id,
        state: 'completed',
        outcome: 'pass',
        requestedConfig: { path: '/fast' },
        effectiveConfig: { targetUrl: 'https://verified.example.com/fast', ratePerSecond: 1, durationSeconds: 30 },
        summary: {
          requests: { total: 30, successful: 30, failed: 0, timeouts: 0, errorRatePct: 0 },
          latencies: { p50Ms: 120, p90Ms: 150, p95Ms: 180, p99Ms: 210, minMs: 90, maxMs: 250 },
          workload: { actualAvgRateRps: 1 },
          statusCodes: { '200': 30 },
        },
        startedAt: new Date(),
        completedAt: new Date(),
      })
      .returning();

    // 1. JSON report
    const jsonRes = await app.inject({
      method: 'GET',
      url: `/api/v1/runs/${compRun!.id}/report?format=json`,
      headers: { cookie: sessionCookie },
    });
    expect(jsonRes.statusCode).toBe(200);
    const reportData = JSON.parse(jsonRes.body);
    expect(reportData.run.id).toBe(compRun!.id);
    expect(reportData.summary.totalRequests).toBe(30);

    // 2. HTML report
    const htmlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/runs/${compRun!.id}/report?format=html`,
      headers: { cookie: sessionCookie },
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');
    expect(htmlRes.body).toContain('LoadSentry Test Run Report');
    expect(htmlRes.body).toContain(compRun!.id);

    // 3. CSV report
    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/runs/${compRun!.id}/report?format=csv`,
      headers: { cookie: sessionCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    // 4. Summary CSV report
    const sumCsvRes = await app.inject({
      method: 'GET',
      url: `/api/v1/runs/${compRun!.id}/report?format=summary-csv`,
      headers: { cookie: sessionCookie },
    });
    expect(sumCsvRes.statusCode).toBe(200);
    expect(sumCsvRes.body).toContain('Run ID');
  });

  it('compares two runs with regression delta calculations', async () => {
    // Run 1 (Baseline)
    const [run1] = await db
      .insert(schema.testRuns)
      .values({
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        profileVersion: 1,
        createdBy: testUser.id,
        state: 'completed',
        outcome: 'pass',
        requestedConfig: { path: '/fast' },
        effectiveConfig: { targetUrl: 'https://verified.example.com/fast', path: '/fast', ratePerSecond: 2, durationSeconds: 30 },
        summary: {
          requests: { total: 60, successful: 60, failed: 0, errorRatePct: 0 },
          latencies: { p50Ms: 100, p95Ms: 200, p99Ms: 300 },
          workload: { actualAvgRateRps: 2 },
        },
      })
      .returning();

    // Run 2 (Higher latency)
    const [run2] = await db
      .insert(schema.testRuns)
      .values({
        targetId: verifiedTarget.id,
        profileId: defaultProfile.id,
        profileVersion: 1,
        createdBy: testUser.id,
        state: 'completed',
        outcome: 'pass',
        requestedConfig: { path: '/fast' },
        effectiveConfig: { targetUrl: 'https://verified.example.com/fast', path: '/fast', ratePerSecond: 2, durationSeconds: 30 },
        summary: {
          requests: { total: 60, successful: 58, failed: 2, errorRatePct: 3.3 },
          latencies: { p50Ms: 150, p95Ms: 350, p99Ms: 500 },
          workload: { actualAvgRateRps: 2 },
        },
      })
      .returning();

    const compareRes = await app.inject({
      method: 'POST',
      url: `/api/v1/runs/${run2!.id}/compare`,
      headers: { cookie: sessionCookie },
      payload: { baselineRunId: run1!.id },
    });

    expect(compareRes.statusCode).toBe(200);
    const comp = JSON.parse(compareRes.body);
    expect(comp.compatible).toBe(true);
    expect(comp.comparisons.p95LatencyMs.delta).toBe(150); // 350 - 200
    expect(comp.comparisons.p95LatencyMs.pctDelta).toBe(75); // +75%
    expect(comp.findings.some((f: string) => f.includes('P95 latency increased'))).toBe(true);
  });
});
