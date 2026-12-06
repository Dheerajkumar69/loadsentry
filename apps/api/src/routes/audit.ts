import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { and, desc, eq, gte, ilike, lte, sql, type SQL } from 'drizzle-orm';
import { auditEvents, users } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

interface ListAuditQuery {
  page?: number;
  limit?: number;
  action?: string;
  actorId?: string;
  targetType?: string;
  from?: string;
  to?: string;
}

export async function auditRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
): Promise<void> {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth, requireRole('admin')],
      schema: {
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'integer', minimum: 1, default: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            action: { type: 'string' },
            actorId: { type: 'string' },
            targetType: { type: 'string' },
            from: { type: 'string' },
            to: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const db = request.server.db;
      const {
        page = 1,
        limit = 20,
        action,
        actorId,
        targetType,
        from,
        to,
      } = (request.query as ListAuditQuery) || {};
      const offset = (page - 1) * limit;

      const conditions: SQL[] = [];
      if (action && action.trim()) {
        conditions.push(ilike(auditEvents.action, `%${action.trim()}%`));
      }
      if (actorId && actorId.trim()) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId.trim());
        if (isUuid) {
          conditions.push(eq(auditEvents.actorId, actorId.trim()));
        } else {
          conditions.push(ilike(users.email, `%${actorId.trim()}%`));
        }
      }
      if (targetType && targetType.trim()) {
        conditions.push(eq(auditEvents.targetType, targetType.trim()));
      }
      if (from) {
        const fromDate = new Date(from);
        if (!Number.isNaN(fromDate.getTime())) {
          conditions.push(gte(auditEvents.createdAt, fromDate));
        }
      }
      if (to) {
        const toDate = new Date(to);
        if (!Number.isNaN(toDate.getTime())) {
          conditions.push(lte(auditEvents.createdAt, toDate));
        }
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [countRes] = await db
        .select({ count: sql<string>`count(*)` })
        .from(auditEvents)
        .leftJoin(users, eq(auditEvents.actorId, users.id))
        .where(whereClause);

      const total = parseInt(countRes?.count ?? '0', 10);

      const events = await db
        .select({
          id: auditEvents.id,
          actorId: auditEvents.actorId,
          actorEmail: users.email,
          action: auditEvents.action,
          targetType: auditEvents.targetType,
          targetRefId: auditEvents.targetRefId,
          runId: auditEvents.runId,
          metadata: auditEvents.metadata,
          createdAt: auditEvents.createdAt,
        })
        .from(auditEvents)
        .leftJoin(users, eq(auditEvents.actorId, users.id))
        .where(whereClause)
        .orderBy(desc(auditEvents.createdAt))
        .limit(limit)
        .offset(offset);

      return reply.send({
        events,
        total,
        page,
        limit,
      });
    }
  );
}
