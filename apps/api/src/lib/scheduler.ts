import crypto from 'node:crypto';
import { and, eq, inArray, isNull, lte } from 'drizzle-orm';
import { signRunManifest } from '@loadsentry/safety-policy';
import type { Database } from '../db/connection.js';
import {
  auditEvents,
  systemSettings,
  targets,
  testProfiles,
  testRuns,
  testSchedules,
} from '../db/schema.js';
import type { Config } from '../config.js';
import { getNextRunDate } from './cron.js';

interface SchedulerLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
  warn: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
}

export async function triggerScheduleOnce(
  db: Database,
  config: Config,
  scheduleId: string,
  actorId?: string
): Promise<{ runId?: string; skippedReason?: string }> {
  const [schedule] = await db
    .select()
    .from(testSchedules)
    .where(eq(testSchedules.id, scheduleId))
    .limit(1);

  if (!schedule) {
    return { skippedReason: 'Schedule not found' };
  }

  const [target] = await db
    .select()
    .from(targets)
    .where(and(eq(targets.id, schedule.targetId), isNull(targets.deletedAt)))
    .limit(1);

  if (!target) {
    return { skippedReason: 'Target not found or deleted' };
  }

  const isLocal = ['localhost', '127.0.0.1', '::1', 'fixture'].includes(target.hostname.toLowerCase());
  const requiresVerification = target.environment !== 'development' || !isLocal;
  const isVerified =
    target.verificationStatus === 'verified' &&
    (!target.verificationExpiresAt || target.verificationExpiresAt > new Date());

  if (requiresVerification && !isVerified) {
    return { skippedReason: 'Target verification expired or unverified' };
  }

  const [profile] = await db
    .select()
    .from(testProfiles)
    .where(eq(testProfiles.id, schedule.profileId))
    .limit(1);

  if (!profile) {
    return { skippedReason: 'Test profile not found' };
  }

  const profileCfg = (profile.configuration ?? {}) as Record<string, unknown>;
  const schedCfg = (schedule.config ?? {}) as Record<string, unknown>;

  const path =
    typeof schedCfg['path'] === 'string' && schedCfg['path'].startsWith('/')
      ? schedCfg['path']
      : '/';
  const targetUrl = `${target.baseUrl.replace(/\/$/, '')}${path}`;
  const ratePerSecond = Math.min(
    Number(schedCfg['ratePerSecond'] ?? profileCfg['ratePerSecond'] ?? 1),
    config.MAX_REQUESTS_PER_SECOND
  );
  const durationSeconds = Math.min(
    Number(schedCfg['durationSeconds'] ?? profileCfg['durationSeconds'] ?? 30),
    config.MAX_DURATION_SECONDS
  );
  const maxVUs = Math.min(
    Number(schedCfg['maxVUs'] ?? profileCfg['maxVUs'] ?? 2),
    config.MAX_VIRTUAL_USERS
  );
  const maxIterations = Math.min(
    Math.round(ratePerSecond * durationSeconds),
    config.MAX_TOTAL_REQUESTS
  );

  const effectiveConfig = {
    targetId: target.id,
    targetUrl,
    path,
    method: typeof schedCfg['method'] === 'string' ? schedCfg['method'] : 'GET',
    ...(schedCfg['headers'] ? { headers: schedCfg['headers'] } : {}),
    ...(schedCfg['body'] !== undefined ? { body: schedCfg['body'] } : {}),
    ...(schedCfg['endpoints'] ? { endpoints: schedCfg['endpoints'] } : {}),
    profileType: profile.profileType,
    ratePerSecond,
    durationSeconds,
    maxVUs,
    expectedStatus: Number(schedCfg['expectedStatus'] ?? 200),
    thresholds: (schedCfg['thresholds'] ?? profileCfg['thresholds'] ?? {
      p95_latency_ms: 1000,
      max_error_rate: 0.05,
    }) as Record<string, unknown>,
    connectTimeoutMs: 10000,
    requestTimeoutMs: 30000,
    maxIterations,
  };

  const effectiveLimits = {
    maxRequestsPerSecond: config.MAX_REQUESTS_PER_SECOND,
    maxDurationSeconds: config.MAX_DURATION_SECONDS,
    maxVirtualUsers: config.MAX_VIRTUAL_USERS,
    maxTotalRequests: config.MAX_TOTAL_REQUESTS,
  };

  const runId = crypto.randomUUID();
  const manifestSignature = signRunManifest(
    { runId, targetId: target.id, effectiveConfig, effectiveLimits },
    config.JOB_MANIFEST_SECRET
  );

  const txResult = await db.transaction(async (tx) => {
    const activeRuns = await tx
      .select({ id: testRuns.id, targetId: testRuns.targetId })
      .from(testRuns)
      .where(inArray(testRuns.state, ['queued', 'starting', 'running', 'stopping']));

    if (activeRuns.length >= config.MAX_CONCURRENT_TESTS) {
      return { skippedReason: 'Global concurrent run limit reached' };
    }
    if (activeRuns.some((r) => r.targetId === target.id)) {
      return { skippedReason: 'Target already has an active or queued run' };
    }

    await tx.insert(testRuns).values({
      id: runId,
      targetId: target.id,
      profileId: profile.id,
      profileVersion: profile.version,
      createdBy: actorId ?? schedule.createdBy,
      initiatedBy: actorId ?? schedule.createdBy,
      environment: target.environment,
      state: 'queued',
      requestedConfig: schedCfg,
      effectiveConfig,
      configSnapshot: effectiveConfig,
      effectiveLimits,
      manifestSignature,
      encryptedCredentials: target.encryptedCredentials,
      scheduleId: schedule.id,
      queuedAt: new Date(),
    });

    await tx
      .update(testSchedules)
      .set({
        previousRunId: schedule.lastRunId,
        lastRunId: runId,
        lastTriggeredAt: new Date(),
        nextRunAt: getNextRunDate(schedule.cronExpression, new Date()),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(testSchedules.id, schedule.id));

    await tx.insert(auditEvents).values({
      actorId: actorId ?? schedule.createdBy,
      action: 'schedule.triggered',
      targetType: 'test_schedule',
      targetRefId: schedule.id,
      runId,
      metadata: { scheduleName: schedule.name, targetId: target.id },
    });

    return { runId };
  });

  return txResult;
}

export async function triggerDueSchedules(
  db: Database,
  config: Config,
  logger: SchedulerLogger
): Promise<number> {
  const [stopRow] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'emergency_stop'))
    .limit(1);

  const stopVal = stopRow?.value as { active?: boolean } | undefined;
  if (stopVal?.active) {
    return 0;
  }

  const now = new Date();
  const due = await db
    .select()
    .from(testSchedules)
    .where(and(eq(testSchedules.enabled, true), lte(testSchedules.nextRunAt, now)));

  let triggeredCount = 0;
  for (const sched of due) {
    try {
      const res = await triggerScheduleOnce(db, config, sched.id);
      if (res.runId) {
        triggeredCount += 1;
        logger.info({ scheduleId: sched.id, runId: res.runId }, 'Triggered scheduled load test');
      } else if (res.skippedReason) {
        await db
          .update(testSchedules)
          .set({
            lastError: res.skippedReason,
            nextRunAt: getNextRunDate(sched.cronExpression, now),
            updatedAt: now,
          })
          .where(eq(testSchedules.id, sched.id));
        logger.warn({ scheduleId: sched.id, reason: res.skippedReason }, 'Skipped due schedule');
      }
    } catch (err) {
      logger.error({ scheduleId: sched.id, err }, 'Failed to process scheduled run');
    }
  }

  return triggeredCount;
}

export function startRunScheduler(
  db: Database,
  config: Config,
  logger: SchedulerLogger
): () => void {
  const interval = setInterval(() => {
    void triggerDueSchedules(db, config, logger);
  }, 30_000);
  interval.unref();
  return () => clearInterval(interval);
}
