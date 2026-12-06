try { process.loadEnvFile?.('.env'); } catch {}
try { process.loadEnvFile?.('../../.env'); } catch {}

import os from 'os';
import { loadWorkerConfig } from './config.js';
import { initLogger, getLogger } from './logger.js';
import { initDb, closeDb } from './db.js';
import {
  claimNextJob,
  reconcileInterruptedRuns,
  registerWorker,
  sweepExpiredLeases,
  unregisterWorker,
} from './job-claimer.js';
import { executeRun } from './run-executor.js';
import { startWorkerMetricsServer } from './metrics-server.js';

function sleep(ms: number, shouldAbort: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const interval = setInterval(() => {
      if (shouldAbort() || Date.now() - start >= ms) {
        clearInterval(interval);
        resolve();
      }
    }, 100);
  });
}

async function main(): Promise<void> {
  // 1. Load configuration
  const config = loadWorkerConfig();

  // If worker ID was default or empty, construct an informative ID: hostname-pid-timestamp
  if (!process.env['WORKER_ID']) {
    const hostname = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '');
    config.WORKER_ID = `worker-${hostname}-${process.pid}-${Date.now().toString(36)}`;
  }

  // 2. Initialize structured logger
  const logger = initLogger(config.LOG_LEVEL, config.WORKER_ID);
  logger.info(
    {
      workerId: config.WORKER_ID,
      pollIntervalMs: config.POLL_INTERVAL_MS,
      maxRateRps: config.MAX_RATE_RPS,
      maxVUs: config.MAX_VIRTUAL_USERS,
      artifactsDir: config.ARTIFACTS_DIR,
      nodeEnv: config.NODE_ENV,
    },
    'Starting LoadSentry Worker service'
  );

  // 3. Connect to PostgreSQL
  const { pool } = initDb(config.DATABASE_URL);

  // Verify DB connectivity
  try {
    const client = await pool.connect();
    client.release();
    logger.info('Connected to PostgreSQL successfully');
  } catch (err) {
    logger.fatal({ err }, 'Failed to connect to PostgreSQL database');
    process.exit(1);
  }

  // 4. Register worker in database
  try {
    await registerWorker(pool, config.WORKER_ID, config.MAX_VIRTUAL_USERS, logger);
  } catch (err) {
    logger.warn({ err }, 'Failed to register worker in database; continuing');
  }

  // 5. Reconcile interrupted runs previously claimed by this worker & sweep expired leases
  try {
    const reconciledCount = await reconcileInterruptedRuns(pool, config.WORKER_ID, logger);
    if (reconciledCount > 0) {
      logger.info({ count: reconciledCount }, 'Reconciled previously interrupted runs');
    }
    await sweepExpiredLeases(pool, config.LEASE_DURATION_MS, logger);
  } catch (err) {
    logger.error({ err }, 'Error reconciling interrupted runs on startup');
  }

  // 6. Optional Prometheus metrics server
  const stopMetricsServer = config.METRICS_PORT
    ? startWorkerMetricsServer(pool, config.METRICS_PORT, config.WORKER_ID, logger)
    : null;

  // 7. Graceful shutdown coordination
  let isShuttingDown = false;
  let isProcessingRun = false;

  const handleShutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info({ signal }, 'Shutdown signal received, initiating graceful shutdown');

    // Wait if run is currently executing
    if (isProcessingRun) {
      logger.info('Waiting for active test run execution to finish or terminate...');
      const waitStart = Date.now();
      while (isProcessingRun && Date.now() - waitStart < config.GRACEFUL_STOP_TIMEOUT_MS) {
        await sleep(200, () => !isProcessingRun);
      }
    }

    try {
      if (stopMetricsServer) {
        await stopMetricsServer();
      }
      await unregisterWorker(pool, config.WORKER_ID, logger);
      await closeDb();
      logger.info('Worker shutdown completed cleanly');
    } catch (err) {
      logger.error({ err }, 'Error during worker shutdown');
    }

    process.exit(0);
  };

  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
  process.on('SIGINT', () => void handleShutdown('SIGINT'));

  // 7. Polling loop
  logger.info('Entering job polling loop');
  let lastSweepAt = Date.now();
  const sweepIntervalMs = Math.min(config.LEASE_DURATION_MS, 15000);

  while (!isShuttingDown) {
    try {
      if (Date.now() - lastSweepAt >= sweepIntervalMs) {
        lastSweepAt = Date.now();
        await sweepExpiredLeases(pool, config.LEASE_DURATION_MS, logger);
      }

      const claimedRun = await claimNextJob(
        pool,
        config.WORKER_ID,
        config.LEASE_DURATION_MS,
        logger,
        config.MAX_CONCURRENT_TESTS
      );

      if (claimedRun) {
        isProcessingRun = true;
        logger.info(
          { runId: claimedRun.id, targetId: claimedRun.targetId },
          'Claimed run, starting execution'
        );

        try {
          const result = await executeRun(pool, claimedRun, config, logger);
          logger.info(
            { runId: result.runId, finalState: result.finalState, outcome: result.outcome },
            'Finished execution of run'
          );
        } catch (err) {
          logger.error({ err, runId: claimedRun.id }, 'Unhandled error during run execution');
        } finally {
          isProcessingRun = false;
        }
      } else {
        // No runs queued or global concurrency limit active; wait for next poll interval
        await sleep(config.POLL_INTERVAL_MS, () => isShuttingDown);
      }
    } catch (err) {
      logger.error({ err }, 'Unexpected error in worker poll loop');
      await sleep(Math.min(config.POLL_INTERVAL_MS, 5000), () => isShuttingDown);
    }
  }
}

main().catch((err) => {
  const logger = getLogger();
  logger.fatal({ err }, 'Fatal error during worker service startup');
  process.exit(1);
});
