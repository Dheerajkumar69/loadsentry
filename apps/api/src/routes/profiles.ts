import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eq, ne, and, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../db/schema.js';
import { builtinProfiles } from '../db/seed.js';
import { requireAuth } from '../middleware/auth.js';

interface ValidateProfileBody {
  profileType: string;
  configuration: Record<string, unknown>;
}

interface CreateProfileBody {
  name: string;
  description?: string;
  profileType: string;
  configuration: Record<string, unknown>;
}

const ALLOWED_PROFILE_TYPES = [
  'smoke',
  'fixed_rate',
  'gradual_load',
  'baseline',
  'spike',
  'stress',
  'soak',
  'custom',
] as const;

const ProfilePayloadSchema = z.object({
  name: z.string().trim().min(1, 'Profile name is required').max(255),
  description: z.string().trim().max(2000).optional(),
  profileType: z.enum(ALLOWED_PROFILE_TYPES),
  configuration: z.record(z.unknown()),
});

const UpdateProfilePayloadSchema = z
  .object({
    name: z.string().trim().min(1, 'Profile name cannot be empty').max(255).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    profileType: z.enum(ALLOWED_PROFILE_TYPES).optional(),
    configuration: z.record(z.unknown()).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.profileType !== undefined ||
      data.configuration !== undefined,
    { message: 'At least one field must be provided for update' }
  );

function parseDurationSeconds(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (/^\d+s$/.test(s)) return parseInt(s.slice(0, -1), 10);
    if (/^\d+m$/.test(s)) return parseInt(s.slice(0, -1), 10) * 60;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    const m = /^(\d+)m\s*(\d+)s$/.exec(s);
    if (m) return parseInt(m[1]!, 10) * 60 + parseInt(m[2]!, 10);
  }
  return NaN;
}

export async function profileRoutes(fastify: FastifyInstance): Promise<void> {
  // Enforce authentication on all profile routes
  fastify.addHook('preHandler', requireAuth);
  fastify.addHook('preHandler', async (request, reply) => {
    const isReadOnlyValidate = request.method === 'POST' && request.url.endsWith('/validate');
    if (
      request.method !== 'GET' &&
      !isReadOnlyValidate &&
      request.user &&
      !['admin', 'operator'].includes(request.user.role)
    ) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Viewer role is read-only' },
      });
    }
  });

  /**
   * GET /api/v1/profiles
   * Returns list of test profiles. Falls back to built-in seed defaults if table is empty.
   */
  fastify.get(
    '/',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              profiles: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    profileType: { type: 'string' },
                    description: { type: ['string', 'null'] },
                    configuration: { type: 'object' },
                    version: { type: 'integer' },
                    isBuiltin: { type: 'boolean' },
                    createdAt: { type: 'string' },
                    updatedAt: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      const dbProfiles = await fastify.db.select().from(schema.testProfiles);

      if (dbProfiles.length > 0) {
        return reply.send({ profiles: dbProfiles });
      }

      // Hardcoded fallback if database has not yet been seeded
      const defaultProfiles = builtinProfiles.map((p, idx) => ({
        id: `00000000-0000-0000-0000-00000000000${idx + 1}`,
        name: p.name,
        profileType: p.profileType,
        description: p.description,
        configuration: p.configuration,
        version: p.version,
        isBuiltin: p.isBuiltin,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));

      return reply.send({ profiles: defaultProfiles });
    }
  );

  /**
   * POST /api/v1/profiles
   * Creates a custom (non-builtin) test profile.
   */
  fastify.post(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'profileType', 'configuration'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 255 },
            description: { type: 'string', maxLength: 2000 },
            profileType: { type: 'string' },
            configuration: { type: 'object' },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              profile: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  profileType: { type: 'string' },
                  description: { type: ['string', 'null'] },
                  configuration: { type: 'object' },
                  version: { type: 'integer' },
                  isBuiltin: { type: 'boolean' },
                  createdAt: { type: 'string' },
                  updatedAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Body: CreateProfileBody }>, reply: FastifyReply) => {
      const parsed = ProfilePayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid profile payload';
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: firstIssue,
            requestId: request.id,
          },
        });
      }

      const { name, description, profileType, configuration } = parsed.data;

      const [existing] = await fastify.db
        .select({ id: schema.testProfiles.id })
        .from(schema.testProfiles)
        .where(eq(schema.testProfiles.name, name))
        .limit(1);

      if (existing) {
        return reply.status(409).send({
          error: {
            code: 'PROFILE_EXISTS',
            message: `A profile named '${name}' already exists`,
            requestId: request.id,
          },
        });
      }

      const [profile] = await fastify.db
        .insert(schema.testProfiles)
        .values({
          name,
          profileType,
          description: description || null,
          configuration,
          version: 1,
          isBuiltin: false,
        })
        .returning();

      if (profile) {
        await fastify.db.insert(schema.auditEvents).values({
          actorId: request.user?.id ?? null,
          action: 'profile.created',
          targetType: 'profile',
          targetRefId: profile.id,
          metadata: { name: profile.name, profileType: profile.profileType },
        });
      }

      return reply.status(201).send({ profile });
    }
  );

  /**
   * PATCH /api/v1/profiles/:profileId
   * Updates a custom (non-builtin) test profile.
   */
  fastify.patch(
    '/:profileId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['profileId'],
          properties: {
            profileId: { type: 'string' },
          },
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 255 },
            description: { type: ['string', 'null'], maxLength: 2000 },
            profileType: { type: 'string' },
            configuration: { type: 'object' },
          },
        },
      },
    },
    async (
      request: FastifyRequest<{
        Params: { profileId: string };
        Body: Record<string, unknown>;
      }>,
      reply: FastifyReply
    ) => {
      const { profileId } = request.params;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profileId);
      if (!isUuid) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_ID',
            message: 'profileId must be a valid UUID',
            requestId: request.id,
          },
        });
      }

      const parsed = UpdateProfilePayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid profile update payload';
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: firstIssue,
            requestId: request.id,
          },
        });
      }

      const [existing] = await fastify.db
        .select()
        .from(schema.testProfiles)
        .where(eq(schema.testProfiles.id, profileId))
        .limit(1);

      if (!existing) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: `Test profile '${profileId}' not found`,
            requestId: request.id,
          },
        });
      }

      if (existing.isBuiltin) {
        return reply.status(403).send({
          error: {
            code: 'BUILTIN_PROFILE_PROTECTED',
            message: 'Built-in profiles cannot be modified',
            requestId: request.id,
          },
        });
      }

      const updates = parsed.data;
      if (updates.name && updates.name !== existing.name) {
        const [conflict] = await fastify.db
          .select({ id: schema.testProfiles.id })
          .from(schema.testProfiles)
          .where(and(eq(schema.testProfiles.name, updates.name), ne(schema.testProfiles.id, profileId)))
          .limit(1);

        if (conflict) {
          return reply.status(409).send({
            error: {
              code: 'PROFILE_EXISTS',
              message: `A profile named '${updates.name}' already exists`,
              requestId: request.id,
            },
          });
        }
      }

      const [updated] = await fastify.db
        .update(schema.testProfiles)
        .set({
          name: updates.name ?? existing.name,
          description: updates.description !== undefined ? updates.description : existing.description,
          profileType: updates.profileType ?? existing.profileType,
          configuration: updates.configuration ?? existing.configuration,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(schema.testProfiles.id, profileId))
        .returning();

      await fastify.db.insert(schema.auditEvents).values({
        actorId: request.user?.id ?? null,
        action: 'profile.updated',
        targetType: 'profile',
        targetRefId: profileId,
        metadata: {
          name: updated?.name ?? existing.name,
          version: updated?.version ?? existing.version + 1,
        },
      });

      return reply.send({ profile: updated });
    }
  );

  /**
   * DELETE /api/v1/profiles/:profileId
   * Deletes a custom (non-builtin) test profile if not referenced by any test run.
   */
  fastify.delete(
    '/:profileId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['profileId'],
          properties: {
            profileId: { type: 'string' },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: { profileId: string } }>, reply: FastifyReply) => {
      const { profileId } = request.params;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profileId);
      if (!isUuid) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_ID',
            message: 'profileId must be a valid UUID',
            requestId: request.id,
          },
        });
      }

      const [existing] = await fastify.db
        .select()
        .from(schema.testProfiles)
        .where(eq(schema.testProfiles.id, profileId))
        .limit(1);

      if (!existing) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: `Test profile '${profileId}' not found`,
            requestId: request.id,
          },
        });
      }

      if (existing.isBuiltin) {
        return reply.status(403).send({
          error: {
            code: 'BUILTIN_PROFILE_PROTECTED',
            message: 'Built-in profiles cannot be deleted',
            requestId: request.id,
          },
        });
      }

      const [usageCount] = await fastify.db
        .select({ count: sql<string>`count(*)` })
        .from(schema.testRuns)
        .where(eq(schema.testRuns.profileId, profileId));

      if (parseInt(usageCount?.count ?? '0', 10) > 0) {
        return reply.status(409).send({
          error: {
            code: 'PROFILE_IN_USE',
            message: 'Cannot delete a profile that is referenced by existing test runs',
            requestId: request.id,
          },
        });
      }

      await fastify.db.delete(schema.testProfiles).where(eq(schema.testProfiles.id, profileId));

      await fastify.db.insert(schema.auditEvents).values({
        actorId: request.user?.id ?? null,
        action: 'profile.deleted',
        targetType: 'profile',
        targetRefId: profileId,
        metadata: { name: existing.name },
      });

      return reply.status(200).send({ deleted: true, id: profileId });
    }
  );

  /**
   * GET /api/v1/profiles/:profileId
   * Returns a single test profile by ID or built-in identifier.
   */
  fastify.get(
    '/:profileId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['profileId'],
          properties: {
            profileId: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              profile: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  profileType: { type: 'string' },
                  description: { type: ['string', 'null'] },
                  configuration: { type: 'object' },
                  version: { type: 'integer' },
                  isBuiltin: { type: 'boolean' },
                  createdAt: { type: 'string' },
                  updatedAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Params: { profileId: string } }>, reply: FastifyReply) => {
      const { profileId } = request.params;

      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profileId);

      if (isUuid) {
        const [profile] = await fastify.db
          .select()
          .from(schema.testProfiles)
          .where(eq(schema.testProfiles.id, profileId))
          .limit(1);

        if (profile) {
          return reply.send({ profile });
        }
      }

      // Match by profileType or name (case-insensitive) from DB
      const [matchedDbProfile] = await fastify.db
        .select()
        .from(schema.testProfiles)
        .where(
          or(
            eq(schema.testProfiles.profileType, profileId),
            eq(schema.testProfiles.name, profileId)
          )
        )
        .limit(1);

      if (matchedDbProfile) {
        return reply.send({ profile: matchedDbProfile });
      }

      // Fallback: match in built-in default profiles
      const matchedBuiltin = builtinProfiles.find(
        (p, idx) =>
          p.profileType === profileId ||
          p.name.toLowerCase() === profileId.toLowerCase() ||
          profileId === `00000000-0000-0000-0000-00000000000${idx + 1}`
      );

      if (matchedBuiltin) {
        return reply.send({
          profile: {
            id: isUuid ? profileId : `00000000-0000-0000-0000-000000000001`,
            name: matchedBuiltin.name,
            profileType: matchedBuiltin.profileType,
            description: matchedBuiltin.description,
            configuration: matchedBuiltin.configuration,
            version: matchedBuiltin.version,
            isBuiltin: matchedBuiltin.isBuiltin,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      }

      return reply.status(404).send({
        error: {
          code: 'NOT_FOUND',
          message: `Test profile '${profileId}' not found`,
          requestId: request.id,
        },
      });
    }
  );

  /**
   * POST /api/v1/profiles/validate
   * Validates a profile configuration against server-side ceilings and safety policies.
   */
  fastify.post(
    '/validate',
    {
      schema: {
        body: {
          type: 'object',
          required: ['profileType', 'configuration'],
          properties: {
            profileType: { type: 'string' },
            configuration: { type: 'object' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              valid: { type: 'boolean' },
              errors: {
                type: 'array',
                items: { type: 'string' },
              },
              effectiveConfig: {
                type: 'object',
                additionalProperties: true,
              },
            },
          },
        },
      },
    },
    async (request: FastifyRequest<{ Body: ValidateProfileBody }>, reply: FastifyReply) => {
      const { profileType, configuration } = request.body;
      const errors: string[] = [];

      const maxAllowedVUs = fastify.config.MAX_VIRTUAL_USERS ?? 5;
      const maxAllowedRps = fastify.config.MAX_REQUESTS_PER_SECOND ?? 5;
      const maxAllowedDuration = fastify.config.MAX_DURATION_SECONDS ?? 60;
      const maxAllowedBudget = fastify.config.MAX_TOTAL_REQUESTS ?? 300;

      if (!(ALLOWED_PROFILE_TYPES as readonly string[]).includes(profileType)) {
        errors.push(
          `Invalid profileType '${profileType}'. Permitted types: ${ALLOWED_PROFILE_TYPES.join(', ')}`
        );
      }

      const cfg = (configuration || {}) as Record<string, any>;

      // Validate Max VUs
      const rawVUs = cfg.maxVUs ?? cfg.max_vus ?? cfg.vus;
      const maxVUs = rawVUs !== undefined ? Number(rawVUs) : 1;
      if (isNaN(maxVUs) || !Number.isInteger(maxVUs) || maxVUs < 1) {
        errors.push('maxVUs must be a positive integer >= 1');
      } else if (maxVUs > maxAllowedVUs) {
        errors.push(`maxVUs (${maxVUs}) exceeds system limit of ${maxAllowedVUs}`);
      }

      // Expected status code
      const expectedStatus = Number(cfg.expectedStatus ?? cfg.expected_status ?? 200);
      if (isNaN(expectedStatus) || expectedStatus < 100 || expectedStatus > 599) {
        errors.push('expectedStatus must be a valid HTTP status code (100-599)');
      }

      let ratePerSecond: number | undefined;
      let durationSeconds: number | undefined;
      let parsedStages: Array<{ duration: string; durationSeconds: number; target: number }> | undefined;
      let totalPlannedRequests = 0;

      const rateBasedTypes = ['smoke', 'fixed_rate', 'baseline', 'spike', 'stress', 'soak'];
      if (rateBasedTypes.includes(profileType) || (profileType === 'custom' && !Array.isArray(cfg.stages))) {
        const rawRate = cfg.ratePerSecond ?? cfg.rps ?? cfg.rate;
        ratePerSecond = rawRate !== undefined ? Number(rawRate) : 1;
        if (isNaN(ratePerSecond) || ratePerSecond <= 0) {
          errors.push('ratePerSecond must be greater than 0');
        } else if (ratePerSecond > maxAllowedRps) {
          errors.push(
            `ratePerSecond (${ratePerSecond}) exceeds maximum allowed ceiling of ${maxAllowedRps} req/s`
          );
        }

        const rawDuration = cfg.durationSeconds ?? cfg.duration_seconds ?? cfg.duration;
        durationSeconds = rawDuration !== undefined ? Number(rawDuration) : 30;
        if (isNaN(durationSeconds) || durationSeconds < 10) {
          errors.push('durationSeconds must be at least 10 seconds');
        } else if (durationSeconds > maxAllowedDuration) {
          errors.push(
            `durationSeconds (${durationSeconds}s) exceeds maximum allowed ceiling of ${maxAllowedDuration}s`
          );
        }

        if (ratePerSecond > 0 && durationSeconds >= 10) {
          totalPlannedRequests = Math.round(ratePerSecond * durationSeconds);
          if (totalPlannedRequests > maxAllowedBudget) {
            errors.push(
              `Planned request volume (${totalPlannedRequests}) exceeds total request budget of ${maxAllowedBudget}`
            );
          }
        }
      } else if (profileType === 'gradual_load' || profileType === 'custom') {
        const stages = cfg.stages;
        if (!Array.isArray(stages) || stages.length === 0) {
          errors.push('gradual_load requires a non-empty stages array');
        } else {
          parsedStages = [];
          let totalDuration = 0;
          totalPlannedRequests = 0;

          for (let i = 0; i < stages.length; i++) {
            const stg = stages[i];
            const dur = parseDurationSeconds(stg?.duration ?? stg?.durationSeconds ?? stg?.duration_seconds);
            if (isNaN(dur) || dur <= 0) {
              errors.push(`Stage ${i + 1}: duration must be a positive duration (e.g. '15s')`);
            }

            const target = Number(stg?.target ?? stg?.rps ?? stg?.rate);
            if (isNaN(target) || target < 0) {
              errors.push(`Stage ${i + 1}: target must be a non-negative number`);
            } else if (target > maxAllowedRps) {
              errors.push(
                `Stage ${i + 1}: target (${target} req/s) exceeds maximum rate limit of ${maxAllowedRps} req/s`
              );
            }

            if (!isNaN(dur) && dur > 0 && !isNaN(target) && target >= 0) {
              totalDuration += dur;
              totalPlannedRequests += Math.round(target * dur);
              parsedStages.push({
                duration: `${dur}s`,
                durationSeconds: dur,
                target,
              });
            }
          }

          if (totalDuration < 10) {
            errors.push(`Total stages duration (${totalDuration}s) must be at least 10 seconds`);
          } else if (totalDuration > maxAllowedDuration) {
            errors.push(
              `Total stages duration (${totalDuration}s) exceeds maximum allowed ceiling of ${maxAllowedDuration}s`
            );
          }

          if (totalPlannedRequests > maxAllowedBudget) {
            errors.push(
              `Planned request volume (${totalPlannedRequests}) exceeds total request budget of ${maxAllowedBudget}`
            );
          }
        }
      }

      // Validate thresholds if provided
      const rawThresholds = cfg.thresholds;
      const effectiveThresholds: Record<string, number> = {
        p95_latency_ms: 1000,
        max_error_rate: 0.05,
      };

      if (rawThresholds && typeof rawThresholds === 'object') {
        if (rawThresholds.p95_latency_ms !== undefined) {
          const p95 = Number(rawThresholds.p95_latency_ms);
          if (isNaN(p95) || p95 <= 0) {
            errors.push('thresholds.p95_latency_ms must be a positive number');
          } else {
            effectiveThresholds.p95_latency_ms = p95;
          }
        }

        if (rawThresholds.max_error_rate !== undefined) {
          const maxErr = Number(rawThresholds.max_error_rate);
          if (isNaN(maxErr) || maxErr < 0 || maxErr > 1) {
            errors.push('thresholds.max_error_rate must be a decimal between 0 and 1');
          } else {
            effectiveThresholds.max_error_rate = maxErr;
          }
        }
      }

      const isValid = errors.length === 0;

      const effectiveConfig = isValid
        ? {
            profileType,
            ratePerSecond,
            durationSeconds,
            maxVUs,
            expectedStatus,
            stages: parsedStages,
            totalPlannedRequests,
            thresholds: effectiveThresholds,
          }
        : undefined;

      return reply.send({
        valid: isValid,
        errors,
        effectiveConfig,
      });
    }
  );
}
