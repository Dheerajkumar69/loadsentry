import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { profileRoutes } from './profiles.js';
import { auditRoutes } from './audit.js';
import { createSessionToken } from '../middleware/auth.js';
import { type Config } from '../config.js';
import * as schema from '../db/schema.js';

describe('Phase 3 Routes (Profiles CRUD & Audit Log)', () => {
  let app: FastifyInstance;

  const mockConfig: Config = {
    NODE_ENV: 'test',
    PORT: 3000,
    HOST: '0.0.0.0',
    LOG_LEVEL: 'fatal',
    TRUST_PROXY: false,
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    SESSION_SECRET: 'test-session-secret-must-be-at-least-32-chars-long!',
    WORKER_SECRET: 'test-worker-secret-must-be-at-least-32-chars-long!',
    JOB_MANIFEST_SECRET: 'test-job-manifest-secret-at-least-32-chars!',
    ALLOW_PRIVATE_TARGETS: false,
    MAX_VIRTUAL_USERS: 5,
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

  interface MockProfile {
    id: string;
    name: string;
    profileType: string;
    description: string | null;
    configuration: Record<string, unknown>;
    version: number;
    isBuiltin: boolean;
    createdAt: Date;
    updatedAt: Date;
  }

  const mockProfiles: MockProfile[] = [];
  const mockAuditEvents: Array<Record<string, unknown>> = [];
  let mockRunCountForProfile = 0;

  function makeSessionCookie(): string {
    return createSessionToken(
      {
        userId: '11111111-1111-1111-1111-111111111111',
        email: 'admin@loadsentry.local',
        role: 'admin',
        iat: Date.now(),
        exp: Date.now() + 60_000,
      },
      mockConfig.SESSION_SECRET
    );
  }

  const mockDb = {
    select: jest.fn().mockImplementation((selection?: unknown) => ({
      from: jest.fn().mockImplementation((table: unknown) => {
        if (table === schema.testProfiles) {
          const filtered = [...mockProfiles];
          const chain: any = {
            where: jest.fn().mockImplementation(() => chain),
            limit: jest.fn().mockImplementation((n: any) => Promise.resolve(filtered.slice(0, Number(n)))),
            then: (resolve: (v: unknown) => void) => resolve(filtered),
          };
          // Allow test to match by id when select() is called in PATCH/DELETE
          chain.where = jest.fn().mockImplementation((_cond: unknown) => {
            // Simple heuristic: if selection has id only (conflict check), return [] unless duplicate name test
            if (selection && typeof selection === 'object' && 'id' in selection && Object.keys(selection).length === 1) {
              return {
                limit: jest.fn().mockImplementation(() => Promise.resolve([])),
              };
            }
            return {
              limit: jest.fn().mockImplementation((n: any) => Promise.resolve(filtered.slice(0, Number(n)))),
            };
          });
          return chain;
        }
        if (table === schema.testRuns) {
          return {
            where: jest.fn().mockImplementation(() =>
              Promise.resolve([{ count: String(mockRunCountForProfile) }])
            ),
          };
        }
        if (table === schema.auditEvents) {
          const buildChain = (): any => ({
            where: jest.fn().mockImplementation(() => buildChain()),
            orderBy: jest.fn().mockImplementation(() => ({
              limit: jest.fn().mockImplementation((n: any) => ({
                offset: jest.fn().mockImplementation((off: any) =>
                  Promise.resolve(mockAuditEvents.slice(Number(off), Number(off) + Number(n)))
                ),
              })),
            })),
            then: (resolve: (v: unknown) => void) =>
              resolve([{ count: String(mockAuditEvents.length) }]),
          });
          return {
            leftJoin: jest.fn().mockImplementation(() => buildChain()),
          };
        }
        return {
          where: jest.fn().mockImplementation(() => Promise.resolve([])),
          then: (resolve: (v: unknown) => void) => resolve([]),
        };
      }),
    })),
    insert: jest.fn().mockImplementation((table: unknown) => ({
      values: jest.fn().mockImplementation((vals: any) => {
        if (table === schema.testProfiles) {
          const created: MockProfile = {
            id: '22222222-2222-2222-2222-222222222222',
            name: vals.name,
            profileType: vals.profileType,
            description: vals.description ?? null,
            configuration: vals.configuration,
            version: vals.version ?? 1,
            isBuiltin: vals.isBuiltin ?? false,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          mockProfiles.push(created);
          return {
            returning: jest.fn().mockImplementation(() => Promise.resolve([created])),
          };
        }
        mockAuditEvents.push({
          id: `audit-${mockAuditEvents.length + 1}`,
          actorId: vals.actorId ?? null,
          actorEmail: 'admin@loadsentry.local',
          action: vals.action,
          targetType: vals.targetType ?? null,
          targetRefId: vals.targetRefId ?? null,
          runId: vals.runId ?? null,
          metadata: vals.metadata ?? null,
          createdAt: new Date(),
        });
        return Promise.resolve([]);
      }),
    })),
    update: jest.fn().mockImplementation(() => ({
      set: jest.fn().mockImplementation((patch: any) => ({
        where: jest.fn().mockImplementation(() => ({
          returning: jest.fn().mockImplementation(() => {
            if (mockProfiles[0]) {
              Object.assign(mockProfiles[0], patch);
              return Promise.resolve([mockProfiles[0]]);
            }
            return Promise.resolve([]);
          }),
        })),
      })),
    })),
    delete: jest.fn().mockImplementation(() => ({
      where: jest.fn().mockImplementation(() => {
        mockProfiles.length = 0;
        return Promise.resolve([]);
      }),
    })),
  };

  beforeEach(async () => {
    mockProfiles.length = 0;
    mockAuditEvents.length = 0;
    mockRunCountForProfile = 0;

    app = Fastify({ logger: false });
    await app.register(fastifyCookie, { secret: mockConfig.SESSION_SECRET });
    app.decorate('db', mockDb as any);
    app.decorate('config', mockConfig);
    await app.register(profileRoutes, { prefix: '/api/v1/profiles' });
    await app.register(auditRoutes, { prefix: '/api/v1/audit-events' });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates, updates, and deletes a custom profile while logging audit events', async () => {
    const cookie = makeSessionCookie();

    // Create custom profile
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/profiles',
      cookies: { session: cookie },
      payload: {
        name: 'My Custom Smoke',
        description: 'Custom test profile',
        profileType: 'custom',
        configuration: { ratePerSecond: 2, durationSeconds: 20, maxVUs: 2 },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = JSON.parse(createRes.payload);
    expect(createdBody.profile.name).toBe('My Custom Smoke');
    expect(createdBody.profile.isBuiltin).toBe(false);

    // Update custom profile
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/profiles/${createdBody.profile.id}`,
      cookies: { session: cookie },
      payload: {
        name: 'My Updated Smoke',
        configuration: { ratePerSecond: 3, durationSeconds: 30, maxVUs: 2 },
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patchedBody = JSON.parse(patchRes.payload);
    expect(patchedBody.profile.name).toBe('My Updated Smoke');
    expect(patchedBody.profile.version).toBe(2);

    // Delete custom profile
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/profiles/${createdBody.profile.id}`,
      cookies: { session: cookie },
    });
    expect(delRes.statusCode).toBe(200);
    expect(JSON.parse(delRes.payload)).toEqual({
      deleted: true,
      id: createdBody.profile.id,
    });

    // Verify audit events were recorded and are queryable
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-events?page=1&limit=10',
      cookies: { session: cookie },
    });
    expect(auditRes.statusCode).toBe(200);
    const auditBody = JSON.parse(auditRes.payload);
    expect(auditBody.total).toBe(3);
    expect(auditBody.events.map((e: any) => e.action)).toEqual([
      'profile.created',
      'profile.updated',
      'profile.deleted',
    ]);
  });

  it('rejects editing or deleting a built-in profile with 403', async () => {
    const cookie = makeSessionCookie();
    const builtinId = '33333333-3333-3333-3333-333333333333';
    mockProfiles.push({
      id: builtinId,
      name: 'Smoke Test',
      profileType: 'smoke',
      description: 'Built-in',
      configuration: { ratePerSecond: 1, durationSeconds: 15, maxVUs: 1 },
      version: 1,
      isBuiltin: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/profiles/${builtinId}`,
      cookies: { session: cookie },
      payload: { name: 'Hacked Builtin' },
    });
    expect(patchRes.statusCode).toBe(403);
    expect(JSON.parse(patchRes.payload).error.code).toBe('BUILTIN_PROFILE_PROTECTED');

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/profiles/${builtinId}`,
      cookies: { session: cookie },
    });
    expect(delRes.statusCode).toBe(403);
    expect(JSON.parse(delRes.payload).error.code).toBe('BUILTIN_PROFILE_PROTECTED');
  });

  it('rejects deleting a custom profile that is referenced by test runs with 409', async () => {
    const cookie = makeSessionCookie();
    const customId = '44444444-4444-4444-4444-444444444444';
    mockProfiles.push({
      id: customId,
      name: 'Used Profile',
      profileType: 'custom',
      description: null,
      configuration: { ratePerSecond: 1, durationSeconds: 15, maxVUs: 1 },
      version: 1,
      isBuiltin: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockRunCountForProfile = 2;

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/profiles/${customId}`,
      cookies: { session: cookie },
    });
    expect(delRes.statusCode).toBe(409);
    expect(JSON.parse(delRes.payload).error.code).toBe('PROFILE_IN_USE');
  });
});
