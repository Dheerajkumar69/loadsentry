import crypto from 'node:crypto';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { apiKeys, auditEvents } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(200),
  role: z.enum(['viewer', 'operator', 'admin']).default('operator'),
  scopes: z.array(z.string()).default(['runs:read', 'runs:write']),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});

export async function apiKeyRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
): Promise<void> {
  const { db } = fastify;

  fastify.get('/', { preHandler: [requireAuth] }, async (request, reply) => {
    if (request.user!.role !== 'admin') {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Only administrators can view API keys' },
      });
    }

    const rows = await db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        scopes: apiKeys.scopes,
        role: apiKeys.role,
        expiresAt: apiKeys.expiresAt,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .orderBy(desc(apiKeys.createdAt));

    return reply.send({ apiKeys: rows });
  });

  fastify.post('/', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user!;
    if (user.role !== 'admin') {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Only administrators can create API keys' },
      });
    }

    const parsed = CreateApiKeySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid API key input' },
      });
    }

    const rawToken = `ls_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = rawToken.slice(0, 14);
    const keyHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = parsed.data.expiresInDays
      ? new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const [created] = await db
      .insert(apiKeys)
      .values({
        name: parsed.data.name.trim(),
        keyPrefix,
        keyHash,
        scopes: parsed.data.scopes,
        role: parsed.data.role,
        createdBy: user.id,
        expiresAt,
      })
      .returning({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        scopes: apiKeys.scopes,
        role: apiKeys.role,
        expiresAt: apiKeys.expiresAt,
        createdAt: apiKeys.createdAt,
      });

    await db.insert(auditEvents).values({
      actorId: user.id,
      action: 'api_key.created',
      targetType: 'api_key',
      targetRefId: created!.id,
      metadata: { name: created!.name, role: created!.role },
    });

    return reply.status(201).send({
      apiKey: created,
      token: rawToken, // Returned once only
    });
  });

  fastify.delete<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const user = request.user!;
      if (user.role !== 'admin') {
        return reply.status(403).send({
          error: { code: 'FORBIDDEN', message: 'Only administrators can revoke API keys' },
        });
      }

      const [revoked] = await db
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(eq(apiKeys.id, request.params.id))
        .returning({ id: apiKeys.id });

      if (!revoked) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'API key not found' } });
      }

      await db.insert(auditEvents).values({
        actorId: user.id,
        action: 'api_key.revoked',
        targetType: 'api_key',
        targetRefId: revoked.id,
      });

      return reply.send({ revoked: true });
    }
  );
}
