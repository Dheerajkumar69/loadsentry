import type { FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Config } from './config.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes, setupRoutes } from './routes/auth.js';
import { targetRoutes, approvedHostRoutes } from './routes/targets.js';
import { profileRoutes } from './routes/profiles.js';
import { runRoutes } from './routes/runs.js';
import { workerRoutes } from './routes/workers.js';
import { auditRoutes } from './routes/audit.js';
import { settingsRoutes } from './routes/settings.js';
import { scheduleRoutes } from './routes/schedules.js';
import { webhookRoutes } from './routes/webhooks.js';
import { apiKeyRoutes } from './routes/api-keys.js';
import { userRoutes } from './routes/users.js';
import { metricsRoutes } from './routes/metrics.js';
import { connectDatabase } from './db/connection.js';
import { errorHandler } from './middleware/error-handler.js';
import { startRetentionScheduler } from './lib/retention.js';
import { startRunScheduler } from './lib/scheduler.js';
import { startWebhookPoller } from './lib/webhook-dispatcher.js';

const __appDir = dirname(fileURLToPath(import.meta.url));

async function runMigrationsOnStartup(
  databaseUrl: string,
  logger: { info: (msg: string) => void; error: (msg: string, err?: unknown) => void }
): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    logger.info('Running database migrations...');
    const db = drizzle(pool);
    const drizzleDir = existsSync(join(__appDir, '../drizzle/meta/_journal.json'))
      ? join(__appDir, '../drizzle')
      : join(__appDir, '../../drizzle');
    await migrate(db, { migrationsFolder: drizzleDir });
    logger.info('Database migrations complete.');
  } catch (err) {
    logger.error('Database migration failed', err);
    throw err;
  } finally {
    await pool.end();
  }
}

export async function createApp(fastify: FastifyInstance, config: Config): Promise<void> {
  // Run migrations on startup before registering routes (D1 fix)
  await runMigrationsOnStartup(config.DATABASE_URL, {
    info: (msg) => fastify.log.info(msg),
    error: (msg, err) => fastify.log.error({ err }, msg),
  });

  // Security headers
  await fastify.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameSrc: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
  });

  // CORS — only allow configured dashboard origin
  await fastify.register(fastifyCors, {
    origin: config.DASHBOARD_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Cookies for sessions
  await fastify.register(fastifyCookie, {
    secret: config.SESSION_SECRET,
  });

  // Rate limiting on API routes
  await fastify.register(fastifyRateLimit, {
    max: 100,
    timeWindow: '1 minute',
    errorResponseBuilder: () => ({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please try again later.',
      },
    }),
  });

  // Database connection (PostgreSQL only — no Redis per spec)
  const db = await connectDatabase(config.DATABASE_URL);

  // Decorate fastify with shared resources
  fastify.decorate('db', db);
  fastify.decorate('config', config);

  // Error handler
  fastify.setErrorHandler(errorHandler);

  // Routes
  await fastify.register(healthRoutes);
  await fastify.register(healthRoutes, { prefix: '/api/v1' });
  await fastify.register(authRoutes, { prefix: '/api/v1/auth' });
  await fastify.register(setupRoutes, { prefix: '/api/v1/setup' });
  await fastify.register(approvedHostRoutes, { prefix: '/api/v1/targets' });
  await fastify.register(targetRoutes, { prefix: '/api/v1/targets' });
  await fastify.register(profileRoutes, { prefix: '/api/v1/profiles' });
  await fastify.register(runRoutes, { prefix: '/api/v1/runs' });
  await fastify.register(workerRoutes, { prefix: '/api/v1/workers' });
  await fastify.register(auditRoutes, { prefix: '/api/v1/audit-events' });
  await fastify.register(settingsRoutes, { prefix: '/api/v1/settings' });
  await fastify.register(scheduleRoutes, { prefix: '/api/v1/schedules' });
  await fastify.register(webhookRoutes, { prefix: '/api/v1/webhooks' });
  await fastify.register(apiKeyRoutes, { prefix: '/api/v1/api-keys' });
  await fastify.register(userRoutes, { prefix: '/api/v1/users' });
  await fastify.register(metricsRoutes);

  // Scheduled database retention pruning, run scheduler, and webhook poller (skip in test mode)
  if (config.NODE_ENV !== 'test') {
    const stopRetention = startRetentionScheduler(db, config, fastify.log);
    const stopScheduler = startRunScheduler(db, config, fastify.log);
    const stopWebhookPoller = startWebhookPoller(db, config);
    fastify.addHook('onClose', async () => {
      stopRetention();
      stopScheduler();
      stopWebhookPoller();
    });
  }
}
