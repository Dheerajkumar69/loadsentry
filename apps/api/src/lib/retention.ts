import { and, inArray, lt } from 'drizzle-orm';
import type { Database } from '../db/connection.js';
import { auditEvents, runMetrics, testRuns } from '../db/schema.js';
import type { Config } from '../config.js';

const TERMINAL_RUN_STATES = ['completed', 'failed', 'aborted', 'interrupted'] as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;

export interface RetentionLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
}

export interface RetentionOptions {
  metricsRetentionDays: number;
  auditRetentionDays: number;
  now?: Date;
  logger?: RetentionLogger;
}

export interface RetentionResult {
  metricsDeleted: number;
  auditEventsDeleted: number;
  metricsCutoff: Date | null;
  auditCutoff: Date | null;
}

/**
 * Prunes expired time-bucketed `run_metrics` (for terminal runs only, preserving
 * `test_runs.summary`) and expired `audit_events` rows.
 * Setting retention days to 0 disables pruning for that table.
 */
export async function pruneExpiredData(
  db: Database,
  options: RetentionOptions
): Promise<RetentionResult> {
  const now = options.now ?? new Date();
  let metricsDeleted = 0;
  let auditEventsDeleted = 0;
  let metricsCutoff: Date | null = null;
  let auditCutoff: Date | null = null;

  if (options.metricsRetentionDays > 0) {
    metricsCutoff = new Date(now.getTime() - options.metricsRetentionDays * MS_PER_DAY);
    const terminalRunsSubquery = db
      .select({ id: testRuns.id })
      .from(testRuns)
      .where(inArray(testRuns.state, [...TERMINAL_RUN_STATES]));

    const deletedMetrics = await db
      .delete(runMetrics)
      .where(and(lt(runMetrics.createdAt, metricsCutoff), inArray(runMetrics.runId, terminalRunsSubquery)))
      .returning({ id: runMetrics.id });

    metricsDeleted = deletedMetrics.length;
  }

  if (options.auditRetentionDays > 0) {
    auditCutoff = new Date(now.getTime() - options.auditRetentionDays * MS_PER_DAY);
    const deletedAudit = await db
      .delete(auditEvents)
      .where(lt(auditEvents.createdAt, auditCutoff))
      .returning({ id: auditEvents.id });

    auditEventsDeleted = deletedAudit.length;
  }

  if (metricsDeleted > 0 || auditEventsDeleted > 0) {
    options.logger?.info(
      {
        metricsDeleted,
        auditEventsDeleted,
        metricsCutoff: metricsCutoff?.toISOString() ?? null,
        auditCutoff: auditCutoff?.toISOString() ?? null,
      },
      'Retention cleanup pruned expired records'
    );
  }

  return {
    metricsDeleted,
    auditEventsDeleted,
    metricsCutoff,
    auditCutoff,
  };
}

/**
 * Starts a periodic retention cleanup scheduler. Returns a stop() function
 * that clears all timers.
 */
export function startRetentionScheduler(
  db: Database,
  config: Pick<Config, 'METRICS_RETENTION_DAYS' | 'AUDIT_RETENTION_DAYS' | 'RETENTION_INTERVAL_HOURS'>,
  logger: RetentionLogger
): () => void {
  if (config.METRICS_RETENTION_DAYS === 0 && config.AUDIT_RETENTION_DAYS === 0) {
    return () => {};
  }

  const runCleanup = async () => {
    try {
      await pruneExpiredData(db, {
        metricsRetentionDays: config.METRICS_RETENTION_DAYS,
        auditRetentionDays: config.AUDIT_RETENTION_DAYS,
        logger,
      });
    } catch (err) {
      logger.error({ err }, 'Scheduled retention cleanup failed');
    }
  };

  const initialTimer = setTimeout(() => {
    void runCleanup();
  }, 5000);
  initialTimer.unref();

  const intervalMs = config.RETENTION_INTERVAL_HOURS * MS_PER_HOUR;
  const intervalTimer = setInterval(() => {
    void runCleanup();
  }, intervalMs);
  intervalTimer.unref();

  return () => {
    clearTimeout(initialTimer);
    clearInterval(intervalTimer);
  };
}
