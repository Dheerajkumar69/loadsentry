import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { desc, eq, sql } from 'drizzle-orm';
import { auditEvents } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

interface ListAuditQuery {
  page?: number;
  limit?: number;
  action?: string;
}

export async function auditRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
): Promise<void> {
  fastify.get(
    '/',
    {
      preHandler: requireAuth,
      schema: {
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'integer', minimum: 1, default: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            action: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const db = request.server.db;
      const { page = 1, limit = 20, action } = (request.query as ListAuditQuery) || {};
      const offset = (page - 1) * limit;

      let whereClause = undefined;
      if (action) {
        whereClause = eq(auditEvents.action, action);
      }

      const [countRes] = await db
        .select({ count: sql<string>`count(*)` })
        .from(auditEvents)
        .where(whereClause);

      const total = parseInt(countRes?.count ?? '0', 10);

      const events = await db
        .select()
        .from(auditEvents)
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
