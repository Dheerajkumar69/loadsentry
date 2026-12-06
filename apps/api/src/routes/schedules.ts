import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { auditEvents, targets, testProfiles, testRuns, testSchedules } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { getNextRunDate, isValidCronExpression } from '../lib/cron.js';
import { triggerScheduleOnce } from '../lib/scheduler.js';

const CreateScheduleSchema = z.object({
  name: z.string().min(1).max(200),
  targetId: z.string().uuid(),
  profileId: z.string().uuid(),
  cronExpression: z.string().min(1).max(100),
  enabled: z.boolean().default(true),
  config: z.record(z.unknown()).optional(),
});

const UpdateScheduleSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  cronExpression: z.string().min(1).max(100).optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
});

export async function scheduleRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
): Promise<void> {
  const { db, config } = fastify;

  fastify.get('/', { preHandler: [requireAuth] }, async (_request, reply) => {
    const rows = await db
      .select({
        schedule: testSchedules,
        targetName: targets.name,
        profileName: testProfiles.name,
      })
      .from(testSchedules)
      .leftJoin(targets, eq(testSchedules.targetId, targets.id))
      .leftJoin(testProfiles, eq(testSchedules.profileId, testProfiles.id))
      .orderBy(desc(testSchedules.createdAt));

    const schedules = rows.map((r) => ({
      ...r.schedule,
      targetName: r.targetName ?? 'Unknown Target',
      profileName: r.profileName ?? 'Unknown Profile',
      nextRunAt: r.schedule.nextRunAt ? r.schedule.nextRunAt.toISOString() : null,
      lastTriggeredAt: r.schedule.lastTriggeredAt ? r.schedule.lastTriggeredAt.toISOString() : null,
      createdAt: r.schedule.createdAt.toISOString(),
      updatedAt: r.schedule.updatedAt.toISOString(),
    }));

    return reply.send({ schedules });
  });

  fastify.post(
    '/',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = request.user!;
      if (user.role === 'viewer') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Viewers cannot create schedules' },
        });
      }

      const parsed = CreateScheduleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid schedule input' },
        });
      }

      const data = parsed.data;
      if (!isValidCronExpression(data.cronExpression)) {
        return reply.status(400).send({
          error: { code: 'INVALID_CRON', message: 'Invalid cron expression (expected 5 fields or @hourly/@daily/@weekly/@monthly)' },
        });
      }

      const [target] = await db
        .select({ id: targets.id })
        .from(targets)
        .where(and(eq(targets.id, data.targetId), isNull(targets.deletedAt)))
        .limit(1);
      if (!target) {
        return reply.status(404).send({
          error: { code: 'TARGET_NOT_FOUND', message: 'Target not found' },
        });
      }

      const [profile] = await db
        .select({ id: testProfiles.id })
        .from(testProfiles)
        .where(eq(testProfiles.id, data.profileId))
        .limit(1);
      if (!profile) {
        return reply.status(404).send({
          error: { code: 'PROFILE_NOT_FOUND', message: 'Profile not found' },
        });
      }

      const nextRunAt = data.enabled ? getNextRunDate(data.cronExpression) : null;

      const [created] = await db
        .insert(testSchedules)
        .values({
          name: data.name.trim(),
          targetId: data.targetId,
          profileId: data.profileId,
          createdBy: user.id,
          cronExpression: data.cronExpression.trim(),
          config: data.config ?? {},
          enabled: data.enabled,
          nextRunAt,
        })
        .returning();

      await db.insert(auditEvents).values({
        actorId: user.id,
        action: 'schedule.created',
        targetType: 'test_schedule',
        targetRefId: created!.id,
        metadata: { name: created!.name, cronExpression: created!.cronExpression },
      });

      return reply.status(201).send({ schedule: created });
    }
  );

  fastify.patch<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role === 'viewer') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Viewers cannot modify schedules' },
        });
      }

      const [existing] = await db
        .select()
        .from(testSchedules)
        .where(eq(testSchedules.id, request.params.id))
        .limit(1);

      if (!existing) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Schedule not found' },
        });
      }

      const parsed = UpdateScheduleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input' },
        });
      }

      const data = parsed.data;
      const cronExpr = data.cronExpression ? data.cronExpression.trim() : existing.cronExpression;
      if (data.cronExpression && !isValidCronExpression(cronExpr)) {
        return reply.status(400).send({
          error: { code: 'INVALID_CRON', message: 'Invalid cron expression' },
        });
      }

      const enabled = data.enabled ?? existing.enabled;
      const nextRunAt = enabled ? getNextRunDate(cronExpr) : null;

      const [updated] = await db
        .update(testSchedules)
        .set({
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.cronExpression !== undefined ? { cronExpression: cronExpr } : {}),
          ...(data.enabled !== undefined ? { enabled } : {}),
          ...(data.config !== undefined ? { config: data.config } : {}),
          nextRunAt,
          updatedAt: new Date(),
        })
        .where(eq(testSchedules.id, existing.id))
        .returning();

      return reply.send({ schedule: updated });
    }
  );

  fastify.delete<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role === 'viewer') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Viewers cannot delete schedules' },
        });
      }

      await db.update(testRuns).set({ scheduleId: null }).where(eq(testRuns.scheduleId, request.params.id));
      const deleted = await db
        .delete(testSchedules)
        .where(eq(testSchedules.id, request.params.id))
        .returning({ id: testSchedules.id });

      if (deleted.length === 0) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Schedule not found' },
        });
      }

      return reply.send({ deleted: true, id: request.params.id });
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/:id/trigger',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role === 'viewer') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Viewers cannot trigger schedules' },
        });
      }

      const result = await triggerScheduleOnce(db, config, request.params.id, user.id);
      if (result.skippedReason) {
        return reply.status(409).send({
          error: { code: 'SCHEDULE_SKIPPED', message: result.skippedReason },
        });
      }

      return reply.status(201).send({ runId: result.runId });
    }
  );
}
