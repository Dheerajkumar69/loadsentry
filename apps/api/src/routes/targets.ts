import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { and, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import * as schema from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { validateAndNormalizeTargetUrl, isPrivateAddress } from '../lib/url-validator.js';
import { checkDnsTxtChallenge, generateVerificationToken, getRecordName } from '../lib/dns-verifier.js';
import {
  isBlockedAddress,
  TargetCredentialsSchema,
  encryptCredentials,
  type TargetCredentials,
} from '@loadsentry/safety-policy';

interface ListTargetsQuery {
  page?: number;
  limit?: number;
  environment?: string;
  verificationStatus?: string;
}

interface CreateTargetBody {
  name: string;
  url?: string;
  baseUrl?: string; // Dashboard sends baseUrl; url is the legacy/API-direct alias
  environment: 'development' | 'staging' | 'production';
  notes?: string;
  authorizedPaths?: string[];
  credentials?: TargetCredentials | null;
}

interface UpdateTargetBody {
  name?: string;
  notes?: string;
  authorizedPaths?: string[];
  credentials?: TargetCredentials | null;
}

interface CreateVerificationBody {
  method?: 'dns-txt' | 'http-file';
}

interface TargetIdParam {
  targetId: string;
}

function normalizeAuthorizedPaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['/'];
  const normalized = raw
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => (p.startsWith('/') ? p : `/${p}`));
  return normalized.length > 0 ? Array.from(new Set(normalized)) : ['/'];
}

async function checkHttpFileChallenge(
  url: string,
  expectedTokenHash: string,
  allowPrivateAddresses: boolean
): Promise<{ verified: boolean; error?: string }> {
  try {
    if (!allowPrivateAddresses) {
      const hostname = new URL(url).hostname;
      const addresses = await dns.lookup(hostname, { all: true });
      for (const addr of addresses) {
        const check = isBlockedAddress(addr.address);
        if (check.blocked) {
          return { verified: false, error: `Verification host resolves to blocked address ${addr.address}` };
        }
      }
    }

    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
      return { verified: false, error: `HTTP ${res.status} while fetching verification file` };
    }
    const body = (await res.text()).trim();
    const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
    return bodyHash === expectedTokenHash
      ? { verified: true }
      : { verified: false, error: 'Verification file content did not match the challenge token' };
  } catch (err) {
    return {
      verified: false,
      error: `Failed to fetch verification file: ${(err as Error).message}`,
    };
  }
}

function isValidWorkerSecret(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Internal worker/egress route: GET /api/v1/targets/approved-hosts
 * Registered separately from targetRoutes so it uses x-worker-secret auth
 * instead of user session auth.
 */
export async function approvedHostRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get('/approved-hosts', async (request, reply) => {
    const secret = request.headers['x-worker-secret'];
    if (typeof secret !== 'string' || !isValidWorkerSecret(secret, request.server.config.WORKER_SECRET)) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'A valid x-worker-secret header is required',
          requestId: request.id,
        },
      });
    }

    const now = new Date();
    const rows = await fastify.db
      .selectDistinct({ hostname: schema.targets.hostname })
      .from(schema.targets)
      .where(
        and(
          isNull(schema.targets.deletedAt),
          eq(schema.targets.verificationStatus, 'verified'),
          or(
            isNull(schema.targets.verificationExpiresAt),
            gt(schema.targets.verificationExpiresAt, now)
          )
        )
      );

    return reply.send({
      hosts: rows.map((r) => r.hostname.toLowerCase()),
    });
  });
}

export async function targetRoutes(fastify: FastifyInstance): Promise<void> {
  // Enforce authentication on all target routes
  fastify.addHook('preHandler', requireAuth);
  fastify.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'GET' && request.user && !['admin', 'operator'].includes(request.user.role)) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Viewer role is read-only' },
      });
    }
  });

  /**
   * GET /api/v1/targets
   * Returns paginated list of active targets with latest test run summary.
   */
  fastify.get(
    '/',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'integer', minimum: 1, default: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            environment: { type: 'string', enum: ['development', 'staging', 'production'] },
            verificationStatus: {
              type: 'string',
              enum: ['unverified', 'pending', 'verified', 'expired', 'failed'],
            },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              targets: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    userId: { type: 'string' },
                    name: { type: 'string' },
                    baseUrl: { type: 'string' },
                    hostname: { type: 'string' },
                    port: { type: 'integer' },
                    scheme: { type: 'string' },
                    environment: { type: 'string' },
                    verificationStatus: { type: 'string' },
                    verifiedAt: { type: ['string', 'null'] },
                    verificationExpiresAt: { type: ['string', 'null'] },
                    authorizedPaths: { type: 'array', items: { type: 'string' } },
                    notes: { type: ['string', 'null'] },
                    createdAt: { type: 'string' },
                    updatedAt: { type: 'string' },
                    lastTestRun: {
                      type: ['object', 'null'],
                      properties: {
                        id: { type: 'string' },
                        state: { type: 'string' },
                        outcome: { type: ['string', 'null'] },
                        startedAt: { type: ['string', 'null'] },
                        finishedAt: { type: ['string', 'null'] },
                        summary: { type: ['object', 'null'], additionalProperties: true },
                      },
                    },
                  },
                },
              },
              total: { type: 'integer' },
              page: { type: 'integer' },
              limit: { type: 'integer' },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Querystring: ListTargetsQuery }>, reply: FastifyReply) => {
      const page = request.query.page && request.query.page > 0 ? request.query.page : 1;
      const limit = request.query.limit && request.query.limit > 0 ? Math.min(request.query.limit, 100) : 20;
      const offset = (page - 1) * limit;

      const conditions = [isNull(schema.targets.deletedAt)];

      if (request.query.environment) {
        conditions.push(eq(schema.targets.environment, request.query.environment));
      }
      if (request.query.verificationStatus) {
        conditions.push(eq(schema.targets.verificationStatus, request.query.verificationStatus));
      }

      const whereClause = and(...conditions);

      // Count total targets
      const [countResult] = await fastify.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.targets)
        .where(whereClause);
      const total = countResult?.count ?? 0;

      // Select targets for current page
      const targetsList = await fastify.db
        .select()
        .from(schema.targets)
        .where(whereClause)
        .orderBy(desc(schema.targets.createdAt))
        .limit(limit)
        .offset(offset);

      // Fetch last test run for each target
      const targetIds = targetsList.map((t) => t.id);
      const lastRunsMap = new Map<string, typeof schema.testRuns.$inferSelect>();

      if (targetIds.length > 0) {
        const testRuns = await fastify.db
          .select()
          .from(schema.testRuns)
          .where(inArray(schema.testRuns.targetId, targetIds))
          .orderBy(desc(schema.testRuns.createdAt));

        for (const run of testRuns) {
          if (!lastRunsMap.has(run.targetId)) {
            lastRunsMap.set(run.targetId, run);
          }
        }
      }

      const formattedTargets = targetsList.map((target) => {
        const lastRun = lastRunsMap.get(target.id);
        return {
          id: target.id,
          userId: target.userId,
          name: target.name,
          baseUrl: target.baseUrl,
          hostname: target.hostname,
          port: target.port,
          scheme: target.scheme,
          environment: target.environment,
          verificationStatus: target.verificationStatus,
          verifiedAt: target.verifiedAt ? target.verifiedAt.toISOString() : null,
          verificationExpiresAt: target.verificationExpiresAt
            ? target.verificationExpiresAt.toISOString()
            : null,
          authorizedPaths: normalizeAuthorizedPaths(target.authorizedPaths),
          hasCredentials: Boolean(target.encryptedCredentials),
          credentialsType: target.credentialsType ?? null,
          notes: target.notes,
          createdAt: target.createdAt.toISOString(),
          updatedAt: target.updatedAt.toISOString(),
          lastTestRun: lastRun
            ? {
                id: lastRun.id,
                state: lastRun.state,
                outcome: lastRun.outcome,
                startedAt: lastRun.startedAt ? lastRun.startedAt.toISOString() : null,
                finishedAt: lastRun.finishedAt ? lastRun.finishedAt.toISOString() : null,
                summary: (lastRun.summary as Record<string, unknown>) ?? null,
              }
            : null,
        };
      });

      return reply.send({
        targets: formattedTargets,
        total,
        page,
        limit,
      });
    }
  );

  /**
   * POST /api/v1/targets
   * Creates a new load test target.
   */
  fastify.post(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'environment'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 255 },
            url: { type: 'string', minLength: 1, maxLength: 2048 },
            baseUrl: { type: 'string', minLength: 1, maxLength: 2048 },
            environment: { type: 'string', enum: ['development', 'staging', 'production'] },
            notes: { type: 'string', maxLength: 2000 },
            authorizedPaths: { type: 'array', items: { type: 'string' } },
            credentials: { type: ['object', 'null'] },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              target: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  userId: { type: 'string' },
                  name: { type: 'string' },
                  baseUrl: { type: 'string' },
                  hostname: { type: 'string' },
                  port: { type: 'integer' },
                  scheme: { type: 'string' },
                  environment: { type: 'string' },
                  verificationStatus: { type: 'string' },
                  verifiedAt: { type: ['string', 'null'] },
                  verificationExpiresAt: { type: ['string', 'null'] },
                  authorizedPaths: { type: 'array', items: { type: 'string' } },
                  hasCredentials: { type: 'boolean' },
                  credentialsType: { type: ['string', 'null'] },
                  notes: { type: ['string', 'null'] },
                  createdAt: { type: 'string' },
                  updatedAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Body: CreateTargetBody }>, reply: FastifyReply) => {
      const { name, environment, notes } = request.body;
      // Accept either `url` (direct API callers) or `baseUrl` (dashboard)
      const url = (request.body.url || request.body.baseUrl || '').trim();

      // 1. Validate URL using validateAndNormalizeTargetUrl
      const validation = validateAndNormalizeTargetUrl(
        url,
        fastify.config.ALLOW_PRIVATE_TARGETS,
        environment
      );

      if (!validation.valid || !validation.normalized) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_URL',
            message: validation.error || 'Invalid target URL format',
            requestId: request.id,
          },
        });
      }

      const { scheme, hostname, port, baseUrl } = validation.normalized;

      // 2. For 'production' environment, require https
      if (environment === 'production' && scheme !== 'https') {
        return reply.status(400).send({
          error: {
            code: 'HTTPS_REQUIRED',
            message: 'Production targets must use HTTPS scheme',
            requestId: request.id,
          },
        });
      }

      // 3. For 'development', allow http only if ALLOW_PRIVATE_TARGETS=true or url is fixture hostname
      const isFixture = hostname === 'fixture' || hostname === 'loadsentry-fixture';
      if (scheme === 'http') {
        if (environment === 'development') {
          if (!fastify.config.ALLOW_PRIVATE_TARGETS && !isFixture) {
            return reply.status(400).send({
              error: {
                code: 'HTTP_NOT_ALLOWED',
                message: 'HTTP scheme in development is only allowed for fixture hostname or when ALLOW_PRIVATE_TARGETS is true',
                requestId: request.id,
              },
            });
          }
        } else {
          return reply.status(400).send({
            error: {
              code: 'HTTP_NOT_ALLOWED',
              message: 'HTTP scheme is not permitted outside development environment',
              requestId: request.id,
            },
          });
        }
      }

      // 6. Return 409 if target with same hostname:port:scheme already exists and is active
      const [existingTarget] = await fastify.db
        .select({ id: schema.targets.id })
        .from(schema.targets)
        .where(
          and(
            eq(schema.targets.hostname, hostname),
            eq(schema.targets.port, port),
            eq(schema.targets.scheme, scheme),
            isNull(schema.targets.deletedAt)
          )
        )
        .limit(1);

      if (existingTarget) {
        return reply.status(409).send({
          error: {
            code: 'TARGET_EXISTS',
            message: `A target with scheme '${scheme}', host '${hostname}', and port ${port} already exists`,
            requestId: request.id,
          },
        });
      }

      // Resolve authenticated user ID
      const userId = request.user?.id;
      if (!userId) {
        return reply.status(401).send({
          error: {
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
            requestId: request.id,
          },
        });
      }

      // Validate and encrypt target credentials if provided
      let encryptedCredentials: string | null = null;
      let credentialsType: string | null = null;
      if (request.body.credentials !== undefined && request.body.credentials !== null) {
        const encKey = fastify.config.CREDENTIALS_ENCRYPTION_KEY;
        if (!encKey) {
          return reply.status(400).send({
            error: {
              code: 'CREDENTIALS_KEY_NOT_CONFIGURED',
              message: 'CREDENTIALS_ENCRYPTION_KEY must be configured on the server to store target credentials',
              requestId: request.id,
            },
          });
        }
        const credParse = TargetCredentialsSchema.safeParse(request.body.credentials);
        if (!credParse.success) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_CREDENTIALS',
              message: credParse.error.issues[0]?.message ?? 'Invalid target credentials payload',
              requestId: request.id,
            },
          });
        }
        encryptedCredentials = encryptCredentials(credParse.data, encKey);
        credentialsType = credParse.data.type;
      }

      // 4. Insert into targets table with verification_status='unverified'
      const [createdTarget] = await fastify.db
        .insert(schema.targets)
        .values({
          userId,
          name: name.trim(),
          baseUrl,
          hostname,
          port,
          scheme,
          environment,
          verificationStatus: 'unverified',
          authorizedPaths: normalizeAuthorizedPaths(request.body.authorizedPaths),
          encryptedCredentials,
          credentialsType,
          notes: notes ? notes.trim() : null,
        })
        .returning();

      if (!createdTarget) {
        return reply.status(500).send({
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Failed to create target record',
            requestId: request.id,
          },
        });
      }

      // 5. Return created target
      return reply.status(201).send({
        target: {
          id: createdTarget.id,
          userId: createdTarget.userId,
          name: createdTarget.name,
          baseUrl: createdTarget.baseUrl,
          hostname: createdTarget.hostname,
          port: createdTarget.port,
          scheme: createdTarget.scheme,
          environment: createdTarget.environment,
          verificationStatus: createdTarget.verificationStatus,
          verifiedAt: createdTarget.verifiedAt ? createdTarget.verifiedAt.toISOString() : null,
          verificationExpiresAt: createdTarget.verificationExpiresAt
            ? createdTarget.verificationExpiresAt.toISOString()
            : null,
          authorizedPaths: normalizeAuthorizedPaths(createdTarget.authorizedPaths),
          hasCredentials: Boolean(createdTarget.encryptedCredentials),
          credentialsType: createdTarget.credentialsType ?? null,
          notes: createdTarget.notes,
          createdAt: createdTarget.createdAt.toISOString(),
          updatedAt: createdTarget.updatedAt.toISOString(),
        },
      });
    }
  );

  /**
   * GET /api/v1/targets/:targetId
   * Returns single target with verification details and last test run.
   */
  fastify.get(
    '/:targetId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['targetId'],
          properties: {
            targetId: { type: 'string', format: 'uuid' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              target: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  userId: { type: 'string' },
                  name: { type: 'string' },
                  baseUrl: { type: 'string' },
                  hostname: { type: 'string' },
                  port: { type: 'integer' },
                  scheme: { type: 'string' },
                  environment: { type: 'string' },
                  verificationStatus: { type: 'string' },
                  verifiedAt: { type: ['string', 'null'] },
                  verificationExpiresAt: { type: ['string', 'null'] },
                  authorizedPaths: { type: 'array', items: { type: 'string' } },
                  hasCredentials: { type: 'boolean' },
                  credentialsType: { type: ['string', 'null'] },
                  notes: { type: ['string', 'null'] },
                  createdAt: { type: 'string' },
                  updatedAt: { type: 'string' },
                  normalizedHostname: { type: 'string' },
                  verification: {
                    type: ['object', 'null'],
                    properties: {
                      id: { type: 'string' },
                      challengeType: { type: 'string' },
                      recordName: { type: 'string' },
                      recordValue: { type: ['string', 'null'] },
                      expiresAt: { type: 'string' },
                      verifiedAt: { type: ['string', 'null'] },
                    },
                  },
                  latestVerification: {
                    type: ['object', 'null'],
                    properties: {
                      id: { type: 'string' },
                      challengeType: { type: 'string' },
                      dnsRecordName: { type: 'string' },
                      dnsRecordValue: { type: ['string', 'null'] },
                      expiresAt: { type: 'string' },
                      verifiedAt: { type: ['string', 'null'] },
                    },
                  },
                  lastTestRun: {
                    type: ['object', 'null'],
                    properties: {
                      id: { type: 'string' },
                      state: { type: 'string' },
                      outcome: { type: ['string', 'null'] },
                      startedAt: { type: ['string', 'null'] },
                      finishedAt: { type: ['string', 'null'] },
                      summary: { type: ['object', 'null'], additionalProperties: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: TargetIdParam }>, reply: FastifyReply) => {
      const { targetId } = request.params;

      const [target] = await fastify.db
        .select()
        .from(schema.targets)
        .where(and(eq(schema.targets.id, targetId), isNull(schema.targets.deletedAt)))
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: 'Target not found',
            requestId: request.id,
          },
        });
      }

      // Fetch latest verification challenge
      const [verification] = await fastify.db
        .select()
        .from(schema.targetVerifications)
        .where(eq(schema.targetVerifications.targetId, targetId))
        .orderBy(desc(schema.targetVerifications.createdAt))
        .limit(1);

      // Fetch latest test run
      const [lastRun] = await fastify.db
        .select()
        .from(schema.testRuns)
        .where(eq(schema.testRuns.targetId, targetId))
        .orderBy(desc(schema.testRuns.createdAt))
        .limit(1);

      return reply.send({
        target: {
          id: target.id,
          userId: target.userId,
          name: target.name,
          baseUrl: target.baseUrl,
          hostname: target.hostname,
          normalizedHostname: target.hostname,
          port: target.port,
          scheme: target.scheme,
          environment: target.environment,
          verificationStatus: target.verificationStatus,
          verifiedAt: target.verifiedAt ? target.verifiedAt.toISOString() : null,
          verificationExpiresAt: target.verificationExpiresAt
            ? target.verificationExpiresAt.toISOString()
            : null,
          authorizedPaths: normalizeAuthorizedPaths(target.authorizedPaths),
          hasCredentials: Boolean(target.encryptedCredentials),
          credentialsType: target.credentialsType ?? null,
          notes: target.notes,
          createdAt: target.createdAt.toISOString(),
          updatedAt: target.updatedAt.toISOString(),
          verification: verification
            ? {
                id: verification.id,
                challengeType: verification.challengeType,
                recordName: verification.recordName,
                recordValue: verification.recordValue,
                expiresAt: verification.expiresAt.toISOString(),
                verifiedAt: verification.verifiedAt ? verification.verifiedAt.toISOString() : null,
              }
            : null,
          // latestVerification uses field names expected by TargetDetailPage.tsx
          latestVerification: verification
            ? {
                id: verification.id,
                challengeType: verification.challengeType,
                dnsRecordName: verification.recordName,
                dnsRecordValue: verification.recordValue,
                expiresAt: verification.expiresAt.toISOString(),
                verifiedAt: verification.verifiedAt ? verification.verifiedAt.toISOString() : null,
              }
            : null,
          lastTestRun: lastRun
            ? {
                id: lastRun.id,
                state: lastRun.state,
                outcome: lastRun.outcome,
                startedAt: lastRun.startedAt ? lastRun.startedAt.toISOString() : null,
                finishedAt: lastRun.finishedAt ? lastRun.finishedAt.toISOString() : null,
                summary: (lastRun.summary as Record<string, unknown>) ?? null,
              }
            : null,
        },
      });
    }
  );

  /**
   * PATCH /api/v1/targets/:targetId
   * Updates target name or notes (only mutable fields).
   */
  fastify.patch(
    '/:targetId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['targetId'],
          properties: {
            targetId: { type: 'string', format: 'uuid' },
          },
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 255 },
            notes: { type: 'string', maxLength: 2000 },
            authorizedPaths: { type: 'array', items: { type: 'string' } },
            credentials: { type: ['object', 'null'] },
          },
          additionalProperties: false,
        },
        response: {
          200: {
            type: 'object',
            properties: {
              target: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  notes: { type: ['string', 'null'] },
                  authorizedPaths: { type: 'array', items: { type: 'string' } },
                  hasCredentials: { type: 'boolean' },
                  credentialsType: { type: ['string', 'null'] },
                  updatedAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (
      request: FastifyRequest<{ Params: TargetIdParam; Body: UpdateTargetBody }>,
      reply: FastifyReply
    ) => {
      const { targetId } = request.params;
      const { name, notes, authorizedPaths, credentials } = request.body;

      const [existing] = await fastify.db
        .select({ id: schema.targets.id })
        .from(schema.targets)
        .where(and(eq(schema.targets.id, targetId), isNull(schema.targets.deletedAt)))
        .limit(1);

      if (!existing) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: 'Target not found',
            requestId: request.id,
          },
        });
      }

      const updates: Partial<typeof schema.targets.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (name !== undefined) {
        updates.name = name.trim();
      }
      if (notes !== undefined) {
        updates.notes = notes ? notes.trim() : null;
      }
      if (authorizedPaths !== undefined) {
        updates.authorizedPaths = normalizeAuthorizedPaths(authorizedPaths);
      }
      if (credentials !== undefined) {
        if (credentials === null) {
          updates.encryptedCredentials = null;
          updates.credentialsType = null;
        } else {
          const encKey = fastify.config.CREDENTIALS_ENCRYPTION_KEY;
          if (!encKey) {
            return reply.status(400).send({
              error: {
                code: 'CREDENTIALS_KEY_NOT_CONFIGURED',
                message: 'CREDENTIALS_ENCRYPTION_KEY must be configured on the server to store target credentials',
                requestId: request.id,
              },
            });
          }
          const credParse = TargetCredentialsSchema.safeParse(credentials);
          if (!credParse.success) {
            return reply.status(400).send({
              error: {
                code: 'INVALID_CREDENTIALS',
                message: credParse.error.issues[0]?.message ?? 'Invalid target credentials payload',
                requestId: request.id,
              },
            });
          }
          updates.encryptedCredentials = encryptCredentials(credParse.data, encKey);
          updates.credentialsType = credParse.data.type;
        }
      }

      const [updatedTarget] = await fastify.db
        .update(schema.targets)
        .set(updates)
        .where(eq(schema.targets.id, targetId))
        .returning();

      return reply.send({
        target: {
          id: updatedTarget!.id,
          name: updatedTarget!.name,
          notes: updatedTarget!.notes,
          authorizedPaths: normalizeAuthorizedPaths(updatedTarget!.authorizedPaths),
          hasCredentials: Boolean(updatedTarget!.encryptedCredentials),
          credentialsType: updatedTarget!.credentialsType ?? null,
          updatedAt: updatedTarget!.updatedAt.toISOString(),
        },
      });
    }
  );

  /**
   * DELETE /api/v1/targets/:targetId
   * Soft deletes a target. Rejects if target has active test runs.
   */
  fastify.delete(
    '/:targetId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['targetId'],
          properties: {
            targetId: { type: 'string', format: 'uuid' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              id: { type: 'string' },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: TargetIdParam }>, reply: FastifyReply) => {
      const { targetId } = request.params;

      const [target] = await fastify.db
        .select({ id: schema.targets.id })
        .from(schema.targets)
        .where(and(eq(schema.targets.id, targetId), isNull(schema.targets.deletedAt)))
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: 'Target not found',
            requestId: request.id,
          },
        });
      }

      // Check if target has active test runs
      const [activeRun] = await fastify.db
        .select({ id: schema.testRuns.id })
        .from(schema.testRuns)
        .where(
          and(
            eq(schema.testRuns.targetId, targetId),
            inArray(schema.testRuns.state, ['queued', 'starting', 'running', 'stopping'])
          )
        )
        .limit(1);

      if (activeRun) {
        return reply.status(409).send({
          error: {
            code: 'TARGET_BUSY',
            message: 'Target cannot be deleted while it has active or running test workloads',
            requestId: request.id,
          },
        });
      }

      // Soft delete: set deletedAt = NOW()
      await fastify.db
        .update(schema.targets)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.targets.id, targetId));

      return reply.send({
        message: 'Target soft-deleted successfully',
        id: targetId,
      });
    }
  );

  /**
   * POST /api/v1/targets/:targetId/verification
   * Creates a new DNS TXT verification challenge.
   */
  fastify.post(
    '/:targetId/verification',
    {
      schema: {
        params: {
          type: 'object',
          required: ['targetId'],
          properties: {
            targetId: { type: 'string', format: 'uuid' },
          },
        },
        body: {
          type: 'object',
          properties: {
            method: { type: 'string', enum: ['dns-txt', 'http-file'] },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              method: { type: 'string' },
              recordName: { type: 'string' },
              recordValue: { type: 'string' },
              httpPath: { type: 'string' },
              expiresAt: { type: 'string' },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: TargetIdParam; Body: CreateVerificationBody }>, reply: FastifyReply) => {
      const { targetId } = request.params;
      const method = request.body?.method === 'http-file' ? 'http-file' : 'dns-txt';

      const [target] = await fastify.db
        .select()
        .from(schema.targets)
        .where(and(eq(schema.targets.id, targetId), isNull(schema.targets.deletedAt)))
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: 'Target not found',
            requestId: request.id,
          },
        });
      }

      // Delete any existing challenges for this target first
      await fastify.db
        .delete(schema.targetVerifications)
        .where(eq(schema.targetVerifications.targetId, targetId));

      // Generate random token; only its hash is persisted
      const token = generateVerificationToken();
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const httpPath = '/.well-known/loadsentry-verification.txt';
      const recordName =
        method === 'http-file'
          ? `${target.baseUrl.replace(/\/$/, '')}${httpPath}`
          : getRecordName(target.hostname);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes from now

      await fastify.db.insert(schema.targetVerifications).values({
        targetId: target.id,
        challengeType: method === 'http-file' ? 'http_file' : 'dns_txt',
        tokenHash,
        recordName,
        recordValue: null,
        expiresAt,
      });

      await fastify.db
        .update(schema.targets)
        .set({
          verificationStatus: 'pending',
          verificationExpiresAt: expiresAt,
          updatedAt: new Date(),
        })
        .where(eq(schema.targets.id, targetId));

      return reply.status(201).send({
        method,
        recordName,
        recordValue: token,
        ...(method === 'http-file' ? { httpPath } : {}),
        expiresAt: expiresAt.toISOString(),
      });
    }
  );

  /**
   * POST /api/v1/targets/:targetId/verification/check
   * Verifies DNS TXT record or performs development fixture auto-verification.
   */
  fastify.post(
    '/:targetId/verification/check',
    {
      schema: {
        params: {
          type: 'object',
          required: ['targetId'],
          properties: {
            targetId: { type: 'string', format: 'uuid' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              verified: { type: 'boolean' },
              message: { type: 'string' },
              target: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  verificationStatus: { type: 'string' },
                  verifiedAt: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: TargetIdParam }>, reply: FastifyReply) => {
      const { targetId } = request.params;

      const [target] = await fastify.db
        .select()
        .from(schema.targets)
        .where(and(eq(schema.targets.id, targetId), isNull(schema.targets.deletedAt)))
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: 'Target not found',
            requestId: request.id,
          },
        });
      }

      const now = new Date();

      // For development fixture targets (allowPrivate=true AND hostname is loopback/private): auto-verify without DNS check
      const isFixture = target.hostname === 'fixture' || target.hostname === 'loadsentry-fixture';
      const isPrivateOrLoopback = isPrivateAddress(target.hostname);

      if (fastify.config.ALLOW_PRIVATE_TARGETS && (isPrivateOrLoopback || isFixture)) {
        const [verifiedTarget] = await fastify.db
          .update(schema.targets)
          .set({
            verificationStatus: 'verified',
            verifiedAt: now,
            verificationExpiresAt: null,
            updatedAt: now,
          })
          .where(eq(schema.targets.id, targetId))
          .returning();

        // Mark any pending verification records as verified
        await fastify.db
          .update(schema.targetVerifications)
          .set({ verifiedAt: now })
          .where(
            and(
              eq(schema.targetVerifications.targetId, targetId),
              isNull(schema.targetVerifications.verifiedAt)
            )
          );

        return reply.send({
          verified: true,
          message: 'Target auto-verified successfully (development fixture exception)',
          target: {
            id: verifiedTarget!.id,
            name: verifiedTarget!.name,
            verificationStatus: verifiedTarget!.verificationStatus,
            verifiedAt: verifiedTarget!.verifiedAt ? verifiedTarget!.verifiedAt.toISOString() : null,
          },
        });
      }

      // Look up latest active (unverified and unexpired) verification challenge
      const [verification] = await fastify.db
        .select()
        .from(schema.targetVerifications)
        .where(
          and(
            eq(schema.targetVerifications.targetId, targetId),
            isNull(schema.targetVerifications.verifiedAt),
            sql`${schema.targetVerifications.expiresAt} > ${now}`
          )
        )
        .orderBy(desc(schema.targetVerifications.createdAt))
        .limit(1);

      if (!verification) {
        return reply.status(422).send({
          error: {
            code: 'VERIFICATION_EXPIRED',
            message: 'No active verification challenge found or challenge has expired. Please create a new challenge.',
            requestId: request.id,
          },
        });
      }

      // Verify the challenge using the stored hash (plaintext token is never persisted)
      const challengeResult =
        verification.challengeType === 'http_file'
          ? await checkHttpFileChallenge(
              verification.recordName,
              verification.tokenHash,
              fastify.config.ALLOW_PRIVATE_TARGETS
            )
          : await checkDnsTxtChallenge(
              target.hostname,
              verification.recordName,
              verification.tokenHash
            );

      if (!challengeResult.verified) {
        return reply.status(422).send({
          error: {
            code: 'VERIFICATION_FAILED',
            message: challengeResult.error || 'TXT record verification failed',
            requestId: request.id,
          },
        });
      }

      // Success: mark target and verification challenge as verified
      const [verifiedTarget] = await fastify.db
        .update(schema.targets)
        .set({
          verificationStatus: 'verified',
          verifiedAt: now,
          verificationExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(schema.targets.id, targetId))
        .returning();

      await fastify.db
        .update(schema.targetVerifications)
        .set({ verifiedAt: now })
        .where(eq(schema.targetVerifications.id, verification.id));

      return reply.send({
        verified: true,
        message: 'Domain ownership verified successfully',
        target: {
          id: verifiedTarget!.id,
          name: verifiedTarget!.name,
          verificationStatus: verifiedTarget!.verificationStatus,
          verifiedAt: verifiedTarget!.verifiedAt ? verifiedTarget!.verifiedAt.toISOString() : null,
        },
      });
    }
  );
}
