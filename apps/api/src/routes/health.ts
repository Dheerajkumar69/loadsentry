import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/connection.js';
import type { Config } from '../config.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Database;
    config: Config;
  }
  interface FastifyRequest {
    user?: { id: string; email: string; role: string };
  }
}

export async function healthRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get(
    '/health',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              timestamp: { type: 'string' },
              version: { type: 'string' },
            },
            required: ['status', 'timestamp'],
          },
        },
      },
    },
    async (_request, _reply) => {
      return {
        status: 'ok',
        timestamp: new Date().toISOString(),
        version: '1.0.0',
      };
    },
  );

  fastify.get(
    '/ready',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              timestamp: { type: 'string' },
              services: {
                type: 'object',
                properties: {
                  database: { type: 'string' },
                },
                required: ['database'],
              },
            },
            required: ['status', 'timestamp', 'services'],
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['status', 'reason'],
          },
        },
      },
    },
    async (request, reply) => {
      try {
        await fastify.db.execute(sql`SELECT 1`);
        return {
          status: 'ready',
          timestamp: new Date().toISOString(),
          services: {
            database: 'connected',
          },
        };
      } catch (err) {
        request.log.error(err, 'Readiness check failed');
        return reply.status(503).send({ status: 'not_ready', reason: 'database_unavailable' });
      }
    },
  );
}
