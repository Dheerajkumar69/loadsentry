import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import argon2 from 'argon2';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { auditEvents, users } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const CreateUserSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(12, 'Password must be at least 12 characters').max(256),
  role: z.enum(['admin', 'operator', 'viewer']).default('operator'),
});

const UpdateUserSchema = z.object({
  role: z.enum(['admin', 'operator', 'viewer']).optional(),
  disabled: z.boolean().optional(),
});

export async function userRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
): Promise<void> {
  const { db } = fastify;

  fastify.get(
    '/',
    { preHandler: [requireAuth, requireRole('admin')] },
    async (_request, reply) => {
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
          disabledAt: users.disabledAt,
        })
        .from(users)
        .orderBy(desc(users.createdAt));

      return reply.send({ users: rows });
    }
  );

  fastify.post(
    '/',
    { preHandler: [requireAuth, requireRole('admin')] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = CreateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid user input' },
        });
      }

      const email = parsed.data.email.trim().toLowerCase();
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existing) {
        return reply.status(409).send({
          error: { code: 'EMAIL_EXISTS', message: 'A user with this email already exists' },
        });
      }

      const passwordHash = await argon2.hash(parsed.data.password, { type: argon2.argon2id });

      const [created] = await db
        .insert(users)
        .values({
          email,
          passwordHash,
          role: parsed.data.role,
        })
        .returning({
          id: users.id,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
          disabledAt: users.disabledAt,
        });

      await db.insert(auditEvents).values({
        actorId: request.user!.id,
        action: 'user.created',
        targetType: 'user',
        targetRefId: created!.id,
        metadata: { email: created!.email, role: created!.role },
      });

      return reply.status(201).send({ user: created });
    }
  );

  fastify.patch<{ Params: { id: string } }>(
    '/:id',
    { preHandler: [requireAuth, requireRole('admin')] },
    async (request, reply) => {
      const parsed = UpdateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid update input' },
        });
      }

      const targetUserId = request.params.id;
      const [targetUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);

      if (!targetUser) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'User not found' } });
      }

      // Prevent disabling or demoting the last active admin
      const isDemotingAdmin =
        targetUser.role === 'admin' &&
        ((parsed.data.role !== undefined && parsed.data.role !== 'admin') ||
          parsed.data.disabled === true);

      if (isDemotingAdmin) {
        const otherAdmins = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, 'admin'), isNull(users.disabledAt), ne(users.id, targetUserId)));

        if (otherAdmins.length === 0) {
          return reply.status(409).send({
            error: {
              code: 'LAST_ADMIN_PROTECTED',
              message: 'Cannot disable or demote the last active administrator',
            },
          });
        }
      }

      const [updated] = await db
        .update(users)
        .set({
          ...(parsed.data.role !== undefined ? { role: parsed.data.role } : {}),
          ...(parsed.data.disabled !== undefined
            ? { disabledAt: parsed.data.disabled ? new Date() : null }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetUserId))
        .returning({
          id: users.id,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
          disabledAt: users.disabledAt,
        });

      await db.insert(auditEvents).values({
        actorId: request.user!.id,
        action: 'user.updated',
        targetType: 'user',
        targetRefId: targetUserId,
        metadata: parsed.data,
      });

      return reply.send({ user: updated });
    }
  );
}
