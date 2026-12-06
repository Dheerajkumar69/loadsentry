import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { workers } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

function isValidWorkerSecret(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface HeartbeatBody {
  workerId: string;
  status?: string;
  currentRunId?: string | null;
}

export async function workerRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
): Promise<void> {
  // GET /api/v1/workers - Authenticated route to view worker health
  fastify.get(
    '/',
    {
      preHandler: requireAuth,
    },
    async (request, reply) => {
      const db = request.server.db;
      const allWorkers = await db.select().from(workers).orderBy(desc(workers.updatedAt));
      return reply.send({ workers: allWorkers });
    }
  );

  // POST /api/v1/workers/heartbeat
  fastify.post(
    '/heartbeat',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            workerId: { type: 'string' },
            status: { type: 'string' },
            currentRunId: { type: ['string', 'null'] },
          },
          required: ['workerId'],
        },
      },
    },
    async (request, reply) => {
      const secret = request.headers['x-worker-secret'];
      if (typeof secret !== 'string' || !isValidWorkerSecret(secret, request.server.config.WORKER_SECRET)) {
        return reply.status(401).send({
          error: { code: 'UNAUTHORIZED', message: 'A valid x-worker-secret header is required' },
        });
      }

      const db = request.server.db;
      const body = request.body as HeartbeatBody;

      const [existing] = await db.select().from(workers).where(eq(workers.id, body.workerId)).limit(1);

      if (existing) {
        await db
          .update(workers)
          .set({
            status: body.status ?? existing.status,
            currentRunId: body.currentRunId !== undefined ? body.currentRunId : existing.currentRunId,
            lastHeartbeatAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(workers.id, body.workerId));
      } else {
        await db.insert(workers).values({
          id: body.workerId,
          name: body.workerId,
          status: body.status ?? 'idle',
          capabilities: ['http', 'k6'],
          maxConcurrentRuns: 1,
          maxVirtualUsers: 10,
          currentRunId: body.currentRunId ?? null,
          lastHeartbeatAt: new Date(),
          registeredAt: new Date(),
          updatedAt: new Date(),
        });
      }

      return reply.send({ status: 'ok', receivedAt: new Date().toISOString() });
    }
  );
}
