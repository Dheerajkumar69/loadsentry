import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { auditEvents, webhooks } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { deliverWebhook, validateWebhookUrl } from '../lib/webhook-dispatcher.js';

const CreateWebhookSchema = z.object({
  name: z.string().min(1).max(200),
  provider: z.enum(['json', 'slack', 'discord']).default('json'),
  url: z.string().url().max(2048),
  secret: z.string().min(8).max(256).optional(),
  events: z
    .array(z.enum(['run.completed', 'run.failed', 'run.aborted', 'slo.regression']))
    .min(1)
    .default(['run.completed', 'run.failed', 'run.aborted']),
  enabled: z.boolean().default(true),
});

const UpdateWebhookSchema = CreateWebhookSchema.partial();

export async function webhookRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
): Promise<void> {
  const { db, config } = fastify;

  fastify.get('/', { preHandler: [requireAuth] }, async (_request, reply) => {
    const rows = await db.select().from(webhooks).orderBy(desc(webhooks.createdAt));
    return reply.send({
      webhooks: rows.map((w) => ({
        id: w.id,
        name: w.name,
        provider: w.provider,
        url: w.url,
        hasSecret: Boolean(w.encryptedSecret),
        events: w.events,
        enabled: w.enabled,
        lastDeliveredAt: w.lastDeliveredAt ? w.lastDeliveredAt.toISOString() : null,
        lastStatusCode: w.lastStatusCode,
        lastError: w.lastError,
        createdAt: w.createdAt.toISOString(),
      })),
    });
  });

  fastify.post('/', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user!;
    if (user.role !== 'admin') {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Only administrators can manage webhooks' },
      });
    }

    const parsed = CreateWebhookSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid webhook input' },
      });
    }

    const urlErr = validateWebhookUrl(parsed.data.url, config.ALLOW_PRIVATE_TARGETS);
    if (urlErr) {
      return reply.status(400).send({ error: { code: 'INVALID_WEBHOOK_URL', message: urlErr } });
    }

    const [created] = await db
      .insert(webhooks)
      .values({
        name: parsed.data.name.trim(),
        provider: parsed.data.provider,
        url: parsed.data.url,
        encryptedSecret: parsed.data.secret ?? null,
        events: parsed.data.events,
        enabled: parsed.data.enabled,
        createdBy: user.id,
      })
      .returning();

    await db.insert(auditEvents).values({
      actorId: user.id,
      action: 'webhook.created',
      targetType: 'webhook',
      targetRefId: created!.id,
      metadata: { name: created!.name, provider: created!.provider },
    });

    return reply.status(201).send({
      webhook: {
        id: created!.id,
        name: created!.name,
        provider: created!.provider,
        url: created!.url,
        hasSecret: Boolean(created!.encryptedSecret),
        events: created!.events,
        enabled: created!.enabled,
      },
    });
  });

  fastify.patch<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role !== 'admin') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Only administrators can manage webhooks' },
        });
      }

      const parsed = UpdateWebhookSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input' },
        });
      }

      if (parsed.data.url) {
        const urlErr = validateWebhookUrl(parsed.data.url, config.ALLOW_PRIVATE_TARGETS);
        if (urlErr) {
          return reply.status(400).send({ error: { code: 'INVALID_WEBHOOK_URL', message: urlErr } });
        }
      }

      const [updated] = await db
        .update(webhooks)
        .set({
          ...(parsed.data.name !== undefined ? { name: parsed.data.name.trim() } : {}),
          ...(parsed.data.provider !== undefined ? { provider: parsed.data.provider } : {}),
          ...(parsed.data.url !== undefined ? { url: parsed.data.url } : {}),
          ...(parsed.data.secret !== undefined ? { encryptedSecret: parsed.data.secret } : {}),
          ...(parsed.data.events !== undefined ? { events: parsed.data.events } : {}),
          ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
          updatedAt: new Date(),
        })
        .where(eq(webhooks.id, request.params.id))
        .returning();

      if (!updated) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } });
      }

      return reply.send({ webhook: { ...updated, encryptedSecret: undefined, hasSecret: Boolean(updated.encryptedSecret) } });
    }
  );

  fastify.delete<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role !== 'admin') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Only administrators can delete webhooks' },
        });
      }

      const deleted = await db
        .delete(webhooks)
        .where(eq(webhooks.id, request.params.id))
        .returning({ id: webhooks.id });

      if (deleted.length === 0) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } });
      }

      return reply.send({ deleted: true });
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/:id/test',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role !== 'admin') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Only administrators can test webhooks' },
        });
      }

      const [wh] = await db
        .select()
        .from(webhooks)
        .where(eq(webhooks.id, request.params.id))
        .limit(1);

      if (!wh) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } });
      }

      const result = await deliverWebhook(
        db,
        wh,
        'run.completed',
        {
          runId: '00000000-0000-0000-0000-000000000000',
          targetId: '00000000-0000-0000-0000-000000000000',
          state: 'completed',
          outcome: 'pass',
          stopReason: 'Test webhook delivery from LoadSentry',
        },
        config.ALLOW_PRIVATE_TARGETS
      );

      return reply.send(result);
    }
  );
}
