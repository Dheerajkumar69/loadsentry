import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { eq, inArray } from 'drizzle-orm';
import { systemSettings, testRuns, auditEvents } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

interface EmergencyStopSetting {
  active: boolean;
  activatedAt: string | null;
  reason: string | null;
}

interface EmergencyStopBody {
  active: boolean;
  reason?: string;
}

export async function settingsRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
): Promise<void> {
  // GET /api/v1/settings/emergency-stop
  fastify.get(
    '/emergency-stop',
    {
      preHandler: requireAuth,
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              active: { type: 'boolean' },
              activatedAt: { type: ['string', 'null'] },
              reason: { type: ['string', 'null'] },
            },
            required: ['active', 'activatedAt', 'reason'],
          },
        },
      },
    },
    async (request, reply) => {
      const db = request.server.db;

      const [setting] = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, 'emergency_stop'))
        .limit(1);

      if (!setting) {
        return reply.status(200).send({
          active: false,
          activatedAt: null,
          reason: null,
        });
      }

      const val = setting.value as unknown as Partial<EmergencyStopSetting>;
      return reply.status(200).send({
        active: Boolean(val?.active),
        activatedAt: val?.activatedAt ?? null,
        reason: val?.reason ?? null,
      });
    }
  );

  // POST /api/v1/settings/emergency-stop
  fastify.post(
    '/emergency-stop',
    {
      preHandler: [requireAuth, requireRole('admin')],
      schema: {
        body: {
          type: 'object',
          properties: {
            active: { type: 'boolean' },
            reason: { type: 'string' },
          },
          required: ['active'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              active: { type: 'boolean' },
              activatedAt: { type: ['string', 'null'] },
              reason: { type: ['string', 'null'] },
            },
            required: ['active', 'activatedAt', 'reason'],
          },
        },
      },
    },
    async (request, reply) => {
      const db = request.server.db;
      const body = request.body as EmergencyStopBody;
      const user = request.user!;

      const activatedAt = body.active ? new Date().toISOString() : null;
      const reason = body.active ? (body.reason?.trim() || 'Emergency stop activated by operator') : null;

      const settingValue: EmergencyStopSetting = {
        active: body.active,
        activatedAt,
        reason,
      };

      // Upsert emergency_stop into system_settings
      await db
        .insert(systemSettings)
        .values({
          key: 'emergency_stop',
          value: settingValue,
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            value: settingValue,
            updatedBy: user.id,
            updatedAt: new Date(),
          },
        });

      // If activating: update any active runs
      if (body.active) {
        // Set running/starting runs to stopping
        await db
          .update(testRuns)
          .set({
            state: 'stopping',
            stopReason: reason,
            updatedAt: new Date(),
          })
          .where(inArray(testRuns.state, ['starting', 'running']));

        // Set queued runs to aborted
        await db
          .update(testRuns)
          .set({
            state: 'aborted',
            outcome: 'aborted',
            stopReason: reason,
            finishedAt: new Date(),
            completedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(testRuns.state, 'queued'));

        request.log.warn({ actorId: user.id, reason }, 'Emergency stop activated');
      } else {
        request.log.info({ actorId: user.id }, 'Emergency stop deactivated');
      }

      // Record audit event
      await db.insert(auditEvents).values({
        actorId: user.id,
        action: body.active ? 'emergency_stop.activated' : 'emergency_stop.deactivated',
        targetType: 'system_settings',
        metadata: {
          active: body.active,
          reason,
        },
      });

      return reply.status(200).send(settingValue);
    }
  );

  // GET /api/v1/settings/limits — returns server-enforced safety ceilings (A7 fix)
  fastify.get(
    '/limits',
    {
      preHandler: requireAuth,
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              maxRequestsPerSecond: { type: 'number' },
              maxDurationSeconds: { type: 'integer' },
              maxVirtualUsers: { type: 'integer' },
              maxTotalRequests: { type: 'integer' },
              maxConcurrentTests: { type: 'integer' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const config = request.server.config;
      return reply.send({
        maxRequestsPerSecond: config.MAX_REQUESTS_PER_SECOND,
        maxDurationSeconds: config.MAX_DURATION_SECONDS,
        maxVirtualUsers: config.MAX_VIRTUAL_USERS,
        maxTotalRequests: config.MAX_TOTAL_REQUESTS,
        maxConcurrentTests: config.MAX_CONCURRENT_TESTS,
      });
    }
  );
}
