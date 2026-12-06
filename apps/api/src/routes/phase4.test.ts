import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import argon2 from 'argon2';
import { createApp } from '../app.js';
import type { Config } from '../config.js';
import * as schema from '../db/schema.js';
import { createSessionToken } from '../middleware/auth.js';
import { getNextRunDate, isValidCronExpression } from '../lib/cron.js';
import { validateWebhookUrl } from '../lib/webhook-dispatcher.js';

const testConfig: Config = {
  NODE_ENV: 'test',
  PORT: 0,
  HOST: '127.0.0.1',
  LOG_LEVEL: 'error',
  TRUST_PROXY: false,
  DATABASE_URL:
    process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/loadsentry',
  SESSION_SECRET: 'test-session-secret-must-be-at-least-32-chars-long',
  WORKER_SECRET: 'test-worker-secret-must-be-at-least-32-chars-long',
  JOB_MANIFEST_SECRET: 'test-manifest-secret-must-be-at-least-32-chars-long',
  CREDENTIALS_ENCRYPTION_KEY: 'test-creds-encryption-key-at-least-32-chars',
  ALLOW_PRIVATE_TARGETS: true,
  MAX_VIRTUAL_USERS: 10,
  MAX_REQUESTS_PER_SECOND: 10,
  MAX_DURATION_SECONDS: 60,
  MAX_TOTAL_REQUESTS: 300,
  MAX_CONCURRENT_TESTS: 2,
  MAX_DEPLOYMENT_VUS: 20,
  MAX_DEPLOYMENT_RPS: 20,
  DASHBOARD_ORIGIN: 'http://localhost:5173',
  COOKIE_SECURE: false,
  METRICS_RETENTION_DAYS: 30,
  AUDIT_RETENTION_DAYS: 90,
  RETENTION_INTERVAL_HOURS: 24,
};

describe('Phase 4 Full Product Feature Expansion Integration Tests', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let adminId: string;
  let targetId1: string;
  let targetId2: string;
  let profileId: string;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await createApp(app, testConfig);
    await app.ready();

    const email = `p4-admin-${Date.now()}@example.com`;
    const passwordHash = await argon2.hash('AdminPassword123!', { type: argon2.argon2id });
    const [admin] = await app.db
      .insert(schema.users)
      .values({ email, passwordHash, role: 'admin' })
      .returning();
    adminId = admin!.id;

    const token = createSessionToken(
      { userId: admin!.id, email: admin!.email, role: 'admin', iat: Date.now(), exp: Date.now() + 3600_000 },
      testConfig.SESSION_SECRET
    );
    adminCookie = `session=${token}`;

    const [profile] = await app.db
      .insert(schema.testProfiles)
      .values({
        name: `P4 Smoke ${Date.now()}`,
        profileType: 'smoke',
        configuration: { ratePerSecond: 1, durationSeconds: 10, maxVUs: 1 },
        isBuiltin: false,
      })
      .returning();
    profileId = profile!.id;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('4.2: stores encrypted target credentials without exposing secrets in API responses', async () => {
    const port1 = 10000 + (Date.now() % 20000);
    const port2 = port1 + 1;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/targets',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Auth Target 1',
        baseUrl: `http://localhost:${port1}`,
        environment: 'development',
        authorizedPaths: ['/', '/api/items'],
        credentials: { type: 'bearer', token: 'super-secret-bearer-token' },
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.target.hasCredentials).toBe(true);
    expect(body.target.credentialsType).toBe('bearer');
    expect(JSON.stringify(body)).not.toContain('super-secret-bearer-token');
    targetId1 = body.target.id;

    const res2 = await app.inject({
      method: 'POST',
      url: '/api/v1/targets',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Auth Target 2',
        baseUrl: `http://127.0.0.1:${port2}`,
        environment: 'development',
        authorizedPaths: ['/'],
      },
    });
    expect(res2.statusCode).toBe(201);
    targetId2 = res2.json().target.id;
  });

  it('4.1: supports POST/headers/body/weighted endpoints and rejects hop-by-hop headers & GET body', async () => {
    // Reject hop-by-hop header
    const badHeaderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: {
        targetId: targetId1,
        profileId,
        method: 'POST',
        headers: { Host: 'evil.com' },
      },
    });
    expect(badHeaderRes.statusCode).toBe(400);

    // Reject body on GET
    const badBodyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: {
        targetId: targetId1,
        profileId,
        method: 'GET',
        body: '{"hello":"world"}',
      },
    });
    expect(badBodyRes.statusCode).toBe(400);

    // Valid weighted multi-endpoint POST + GET scenario
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: {
        targetId: targetId1,
        profileId,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"ok":true}',
        endpoints: [
          { path: '/', method: 'GET', weight: 0.7 },
          { path: '/api/items', method: 'POST', weight: 0.3, body: '{"item":1}' },
        ],
      },
    });
    expect(okRes.statusCode).toBe(201);
    const run = okRes.json().run;
    expect(run.effectiveConfig.method).toBe('POST');
    expect(run.effectiveConfig.endpoints).toHaveLength(2);
    expect(run.encryptedCredentials).toBeUndefined();
  });

  it('4.3: enforces per-target concurrency lock (1 active run per target) while allowing concurrent runs on different targets', async () => {
    // targetId1 already has a queued run from previous test
    const dupTargetRes = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { targetId: targetId1, profileId },
    });
    expect(dupTargetRes.statusCode).toBe(409);
    expect(dupTargetRes.json().error.code).toBe('TARGET_CONCURRENT_RUN_ACTIVE');

    // Launching on targetId2 succeeds since MAX_CONCURRENT_TESTS=2
    const otherTargetRes = await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { targetId: targetId2, profileId },
    });
    expect(otherTargetRes.statusCode).toBe(201);

    // Clean up queued runs so subsequent tests aren't blocked
    await app.db
      .update(schema.testRuns)
      .set({ state: 'completed', outcome: 'pass', finishedAt: new Date() })
      .where(eq(schema.testRuns.createdBy, adminId));
  });

  it('4.4: validates cron expressions and manages scheduled recurring tests', async () => {
    expect(isValidCronExpression('*/15 * * * *')).toBe(true);
    expect(isValidCronExpression('@hourly')).toBe(true);
    expect(isValidCronExpression('invalid cron')).toBe(false);
    const next = getNextRunDate('0 * * * *', new Date('2026-01-01T00:10:00Z'));
    expect(next.toISOString()).toBe('2026-01-01T01:00:00.000Z');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Hourly Smoke',
        targetId: targetId1,
        profileId,
        cronExpression: '0 * * * *',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const schedId = createRes.json().schedule.id;

    const triggerRes = await app.inject({
      method: 'POST',
      url: `/api/v1/schedules/${schedId}/trigger`,
      headers: { cookie: adminCookie },
    });
    expect(triggerRes.statusCode).toBe(201);
    expect(triggerRes.json().runId).toBeDefined();

    // Clean up run & delete schedule
    await app.db
      .update(schema.testRuns)
      .set({ state: 'completed', outcome: 'pass', finishedAt: new Date() })
      .where(eq(schema.testRuns.createdBy, adminId));

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/schedules/${schedId}`,
      headers: { cookie: adminCookie },
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('4.5: creates scoped CI/CD API keys and authenticates Bearer requests + validates webhook URLs', async () => {
    const keyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { cookie: adminCookie },
      payload: { name: 'CI Pipeline', role: 'operator' },
    });
    expect(keyRes.statusCode).toBe(201);
    const token = keyRes.json().token as string;
    expect(token.startsWith('ls_live_')).toBe(true);

    // Authenticate using Bearer token
    const runsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/runs',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(runsRes.statusCode).toBe(200);

    // Webhook rejects private IP when ALLOW_PRIVATE_TARGETS=false
    expect(validateWebhookUrl('http://127.0.0.1:9999/hook', false)).toContain('private');
    expect(validateWebhookUrl('https://hooks.slack.com/services/T00/B00/XXX', false)).toBeNull();
  });

  it('4.6: exposes Prometheus /metrics endpoint', async () => {
    const metricsRes = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.headers['content-type']).toContain('text/plain');
    expect(metricsRes.body).toContain('loadsentry_runs_total');
    expect(metricsRes.body).toContain('loadsentry_runs_active');
    expect(metricsRes.body).toContain('loadsentry_http_request_duration_ms_bucket');
  });

  it('4.7: enforces multi-user RBAC (viewer read-only, operator launch, admin management)', async () => {
    const viewerEmail = `viewer-${Date.now()}@example.com`;
    const createViewer = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { cookie: adminCookie },
      payload: { email: viewerEmail, password: 'ViewerPassword123!', role: 'viewer' },
    });
    expect(createViewer.statusCode).toBe(201);
    const viewerId = createViewer.json().user.id;

    const viewerToken = createSessionToken(
      { userId: viewerId, email: viewerEmail, role: 'viewer', iat: Date.now(), exp: Date.now() + 3600_000 },
      testConfig.SESSION_SECRET
    );
    const viewerCookie = `session=${viewerToken}`;

    // Viewer can read runs & targets
    expect((await app.inject({ method: 'GET', url: '/api/v1/runs', headers: { cookie: viewerCookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/targets', headers: { cookie: viewerCookie } })).statusCode).toBe(200);

    // Viewer is blocked from mutations and admin routes
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: viewerCookie },
      payload: { targetId: targetId1, profileId },
    })).statusCode).toBe(403);
    expect((await app.inject({
      method: 'GET',
      url: '/api/v1/audit-events',
      headers: { cookie: viewerCookie },
    })).statusCode).toBe(403);
    expect((await app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: viewerCookie },
    })).statusCode).toBe(403);
  });
});
