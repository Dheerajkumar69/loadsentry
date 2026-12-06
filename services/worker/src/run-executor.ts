import { rm } from 'fs/promises';
import type pg from 'pg';
import type { Logger } from 'pino';
import {
  verifyRunManifest,
  decryptCredentials,
  credentialsToHeaders,
} from '@loadsentry/safety-policy';
import type { WorkerConfig } from './config.js';
import type { ClaimedRun } from './job-claimer.js';
import {
  generateK6Script,
  type EffectiveRunConfig,
  EffectiveRunConfigSchema,
} from './k6-script-generator.js';
import { K6Executor } from './k6-executor.js';
import {
  MetricAggregator,
  parseMetricLine,
  type MetricBucket,
} from './metrics-parser.js';
import {
  evaluateCircuitBreakers,
  type CircuitBreakerConfig,
  type CircuitBreakerState,
} from './circuit-breaker.js';
import { HeartbeatManager } from './heartbeat.js';
import { generateRunReport, type FindingInput } from './report-generator.js';

export interface RunExecutionResult {
  runId: string;
  finalState: 'completed' | 'aborted' | 'failed';
  outcome: 'pass' | 'fail' | 'aborted' | 'error' | 'inconclusive';
  stopReason: string | null;
}

/**
 * Normalizes raw run JSON config into an EffectiveRunConfig.
 */
function normalizeRunConfig(
  run: ClaimedRun,
  workerConfig: WorkerConfig
): { config: EffectiveRunConfig | null; error: string | null } {
  const snapshot = run.configSnapshot;
  const limits = run.effectiveLimits;

  const targetUrl =
    (typeof snapshot['targetUrl'] === 'string' && snapshot['targetUrl']) ||
    (typeof snapshot['url'] === 'string' && snapshot['url']) ||
    (typeof snapshot['baseUrl'] === 'string' && snapshot['baseUrl']) ||
    '';

  if (!targetUrl) {
    return { config: null, error: 'Run snapshot is missing targetUrl' };
  }

  const profileType =
    (typeof snapshot['profileType'] === 'string' && snapshot['profileType']) ||
    (typeof snapshot['type'] === 'string' && snapshot['type']) ||
    'smoke';

  const ratePerSecond = Number(
    snapshot['ratePerSecond'] ??
      snapshot['rate'] ??
      limits['maxRequestsPerSecond'] ??
      workerConfig.MAX_RATE_RPS
  );

  const durationSeconds = Number(
    snapshot['durationSeconds'] ??
      snapshot['duration'] ??
      limits['maxDurationSeconds'] ??
      30
  );

  const maxVUs = Number(
    snapshot['maxVUs'] ??
      limits['maxVirtualUsers'] ??
      workerConfig.MAX_VIRTUAL_USERS
  );

  const expectedStatus = Number(snapshot['expectedStatus'] ?? 200);

  const rawThresholds = (snapshot['thresholds'] ?? {}) as Record<string, unknown>;
  const thresholds = {
    p95_latency_ms: Number(rawThresholds['p95_latency_ms'] ?? 2000),
    p99_latency_ms: Number(rawThresholds['p99_latency_ms'] ?? 5000),
    max_error_rate: Number(rawThresholds['max_error_rate'] ?? 0.05),
  };

  const rawStages = Array.isArray(snapshot['stages']) ? snapshot['stages'] : undefined;
  const stages = rawStages?.map((s) => ({
    duration: String((s as Record<string, unknown>)['duration'] ?? '10s'),
    target: Number((s as Record<string, unknown>)['target'] ?? 1),
  }));

  const rawMaxIterations = Number(snapshot['maxIterations']);
  const maxIterations =
    Number.isFinite(rawMaxIterations) && rawMaxIterations >= 1
      ? Math.min(Math.floor(rawMaxIterations), workerConfig.MAX_TOTAL_REQUESTS)
      : workerConfig.MAX_TOTAL_REQUESTS;

  const method = (typeof snapshot['method'] === 'string' ? snapshot['method'].toUpperCase() : 'GET') as
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE'
    | 'HEAD';
  const headers =
    snapshot['headers'] && typeof snapshot['headers'] === 'object' && !Array.isArray(snapshot['headers'])
      ? (snapshot['headers'] as Record<string, string>)
      : undefined;
  const body = typeof snapshot['body'] === 'string' ? snapshot['body'] : undefined;
  const endpoints = Array.isArray(snapshot['endpoints'])
    ? (snapshot['endpoints'] as Array<Record<string, unknown>>).map((ep) => ({
        path: String(ep['path'] ?? '/'),
        method: (typeof ep['method'] === 'string' ? ep['method'].toUpperCase() : 'GET') as
          | 'GET'
          | 'POST'
          | 'PUT'
          | 'PATCH'
          | 'DELETE'
          | 'HEAD',
        weight: Number(ep['weight'] ?? 1),
        expectedStatus: Array.isArray(ep['expectedStatus'])
          ? (ep['expectedStatus'] as number[])
          : undefined,
        headers:
          ep['headers'] && typeof ep['headers'] === 'object'
            ? (ep['headers'] as Record<string, string>)
            : undefined,
        body: typeof ep['body'] === 'string' ? ep['body'] : undefined,
      }))
    : undefined;

  const candidate = {
    targetUrl,
    method,
    ...(headers ? { headers } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(endpoints && endpoints.length > 0 ? { endpoints } : {}),
    profileType,
    ratePerSecond,
    durationSeconds,
    maxVUs,
    maxIterations,
    expectedStatus,
    stages,
    connectTimeoutMs: Number(snapshot['connectTimeoutMs'] ?? 10000),
    requestTimeoutMs: Number(snapshot['requestTimeoutMs'] ?? 30000),
    thresholds,
  };

  const parseResult = EffectiveRunConfigSchema.safeParse(candidate);
  if (!parseResult.success) {
    return {
      config: null,
      error: `Config schema validation failed: ${JSON.stringify(parseResult.error.issues)}`,
    };
  }

  return { config: parseResult.data, error: null };
}

/**
 * Validates effective configuration against worker safety limits.
 */
function validateWorkerLimits(
  config: EffectiveRunConfig,
  workerConfig: WorkerConfig
): string | null {
  if (config.ratePerSecond > workerConfig.MAX_RATE_RPS) {
    return `Requested rate (${config.ratePerSecond} rps) exceeds worker ceiling (${workerConfig.MAX_RATE_RPS} rps)`;
  }
  if (config.maxVUs > workerConfig.MAX_VIRTUAL_USERS) {
    return `Requested VUs (${config.maxVUs}) exceeds worker ceiling (${workerConfig.MAX_VIRTUAL_USERS})`;
  }
  if (config.durationSeconds > workerConfig.MAX_DURATION_SECONDS) {
    return `Requested duration (${config.durationSeconds}s) exceeds worker ceiling (${workerConfig.MAX_DURATION_SECONDS}s)`;
  }
  return null;
}

/**
 * Persists a single 5-second metric bucket to run_metrics table.
 */
async function persistMetricBucket(
  pool: pg.Pool,
  runId: string,
  bucket: MetricBucket,
  logger: Logger
): Promise<void> {
  const client = await pool.connect();
  try {
    const metricsData = {
      virtualUsers: bucket.activeVUs,
      activeVUs: bucket.activeVUs,
      requestsPerSecond: bucket.requestsPerSecond,
      p50LatencyMs: bucket.p50LatencyMs,
      p90LatencyMs: bucket.p90LatencyMs,
      p95LatencyMs: bucket.p95LatencyMs,
      p99LatencyMs: bucket.p99LatencyMs,
      minLatencyMs: bucket.minLatencyMs,
      maxLatencyMs: bucket.maxLatencyMs,
      errorRatePct: bucket.errorRatePct,
      totalRequests: bucket.totalRequests,
      successfulRequests: bucket.successfulRequests,
      failedRequests: bucket.failedRequests,
      bytesReceived: bucket.bytesReceived,
      bytesSent: bucket.bytesSent,
      timeouts: bucket.timeouts,
      statusCodes: bucket.statusCodes,
    };

    await client.query(
      `INSERT INTO run_metrics (
         run_id, bucket_start, bucket_end, metrics, source, created_at
       )
       VALUES ($1, $2, $3, $4, 'k6', NOW());`,
      [
        runId,
        bucket.bucketStart.toISOString(),
        bucket.bucketEnd.toISOString(),
        JSON.stringify(metricsData),
      ]
    );
  } catch (err) {
    logger.error({ err, runId }, 'Failed to persist metric bucket');
  } finally {
    client.release();
  }
}

/**
 * Persists generated findings to run_findings table.
 */
async function persistFindings(
  pool: pg.Pool,
  findings: FindingInput[],
  logger: Logger
): Promise<void> {
  if (findings.length === 0) return;

  const client = await pool.connect();
  try {
    for (const f of findings) {
      const evidenceData = {
        evidence: f.evidence,
        recommendation: f.recommendation,
        confidence: f.confidence,
        affectedEndpoint: f.affectedEndpoint,
        affectedStage: f.affectedStage,
      };

      await client.query(
        `INSERT INTO run_findings (
           run_id, severity, category, title, description, evidence, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, NOW());`,
        [
          f.runId,
          f.severity,
          f.category,
          f.title,
          f.recommendation || f.evidence || '',
          JSON.stringify(evidenceData),
        ]
      );
    }
  } catch (err) {
    logger.error({ err }, 'Failed to persist findings');
  } finally {
    client.release();
  }
}

async function failRunBeforeExecution(
  pool: pg.Pool,
  runId: string,
  workerId: string,
  errorMsg: string
): Promise<RunExecutionResult> {
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE test_runs
       SET state = 'failed', outcome = 'error', stop_reason = $1, completed_at = NOW(), updated_at = NOW()
       WHERE id = $2;`,
      [errorMsg, runId]
    );
    await client.query(
      `UPDATE workers SET status = 'idle', current_run_id = NULL, updated_at = NOW() WHERE id = $1;`,
      [workerId]
    );
  } finally {
    client.release();
  }
  return { runId, finalState: 'failed', outcome: 'error', stopReason: errorMsg };
}

/**
 * Main Run Orchestrator: executes a claimed test run from start to finish.
 */
export async function executeRun(
  pool: pg.Pool,
  run: ClaimedRun,
  workerConfig: WorkerConfig,
  logger: Logger
): Promise<RunExecutionResult> {
  const runLogger = logger.child({ runId: run.id, targetId: run.targetId });

  // 0. Verify HMAC-SHA256 manifest signature before parsing or executing anything
  const manifestValid = verifyRunManifest(
    {
      runId: run.id,
      targetId: run.targetId,
      effectiveConfig: run.configSnapshot,
      effectiveLimits: run.effectiveLimits,
    },
    run.manifestSignature,
    workerConfig.JOB_MANIFEST_SECRET
  );
  if (!manifestValid) {
    const errorMsg = 'Run manifest signature verification failed';
    runLogger.error({ hasSignature: Boolean(run.manifestSignature) }, errorMsg);
    return failRunBeforeExecution(pool, run.id, workerConfig.WORKER_ID, errorMsg);
  }

  // 1. Normalize and validate configuration
  const { config: effectiveConfig, error: normError } = normalizeRunConfig(
    run,
    workerConfig
  );

  if (!effectiveConfig || normError) {
    const errorMsg = normError ?? 'Invalid run configuration';
    runLogger.error({ error: errorMsg }, 'Run configuration rejected');
    return failRunBeforeExecution(pool, run.id, workerConfig.WORKER_ID, errorMsg);
  }

  // Check worker limit bounds
  const limitError = validateWorkerLimits(effectiveConfig, workerConfig);
  if (limitError) {
    runLogger.error({ error: limitError }, 'Run configuration exceeds safety ceilings');
    return failRunBeforeExecution(pool, run.id, workerConfig.WORKER_ID, limitError);
  }

  // Decrypt target/run credentials if present (never log plaintext secrets)
  let authHeaders: Record<string, string> | undefined;
  if (run.encryptedCredentials) {
    if (!workerConfig.CREDENTIALS_ENCRYPTION_KEY) {
      return failRunBeforeExecution(
        pool,
        run.id,
        workerConfig.WORKER_ID,
        'CREDENTIALS_ENCRYPTION_KEY is not configured on worker to decrypt run credentials'
      );
    }
    try {
      const creds = decryptCredentials(
        run.encryptedCredentials,
        workerConfig.CREDENTIALS_ENCRYPTION_KEY
      );
      authHeaders = credentialsToHeaders(creds);
    } catch {
      return failRunBeforeExecution(
        pool,
        run.id,
        workerConfig.WORKER_ID,
        'Failed to decrypt run authentication credentials'
      );
    }
  }

  // 2. Transition state to 'running'
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE test_runs
       SET state = 'running', updated_at = NOW()
       WHERE id = $1;`,
      [run.id]
    );
  } finally {
    client.release();
  }

  // 3. Generate k6 script
  const scriptContent = generateK6Script(effectiveConfig);

  // 4. Initialize metrics aggregator and circuit breaker config
  const aggregator = new MetricAggregator(5000); // 5-second buckets

  const circuitBreakerConfig: CircuitBreakerConfig = {
    errorRateThreshold: effectiveConfig.thresholds.max_error_rate,
    errorRateWindowSeconds: 30,
    latencyThresholdMs: Math.max(
      effectiveConfig.thresholds.p95_latency_ms * 2,
      effectiveConfig.requestTimeoutMs ?? 30000
    ),
    latencyWindowSeconds: 30,
    consecutiveTimeoutLimit: 10,
    maxDurationSeconds: effectiveConfig.durationSeconds + 15,
    maxTotalRequests: workerConfig.MAX_TOTAL_REQUESTS,
  };

  let circuitBreakerState: CircuitBreakerState = {
    triggered: false,
    reason: null,
    metric: null,
    threshold: null,
    observedValue: null,
    triggeredAt: null,
  };

  // 5. Initialize k6 executor
  const maxIterations = Math.min(
    effectiveConfig.maxIterations ?? workerConfig.MAX_TOTAL_REQUESTS,
    workerConfig.MAX_TOTAL_REQUESTS
  );
  const k6Executor = new K6Executor({
    runId: run.id,
    scriptContent,
    k6BinaryPath: workerConfig.K6_BINARY_PATH,
    artifactsDir: workerConfig.ARTIFACTS_DIR,
    targetUrl: effectiveConfig.targetUrl,
    method: effectiveConfig.method,
    headers: effectiveConfig.headers,
    authHeaders,
    body: effectiveConfig.body,
    endpoints: effectiveConfig.endpoints,
    expectedStatus: effectiveConfig.expectedStatus,
    requestTimeoutMs: effectiveConfig.requestTimeoutMs ?? 30000,
    maxIterations,
    maxArtifactSizeMb: workerConfig.MAX_ARTIFACT_SIZE_MB,
    egressProxyUrl: workerConfig.EGRESS_PROXY_URL,
    maxDurationSeconds: effectiveConfig.durationSeconds + 15,
    gracefulStopTimeoutMs: workerConfig.GRACEFUL_STOP_TIMEOUT_MS,
    forceKillTimeoutMs: workerConfig.FORCE_KILL_TIMEOUT_MS,
    logger: runLogger,
    onMetricLine: (line) => {
      const metricEvent = parseMetricLine(line);
      if (metricEvent) {
        aggregator.addEvent(metricEvent);
      }
    },
  });

  // 6. Start Heartbeat manager
  const heartbeat = new HeartbeatManager({
    pool,
    runId: run.id,
    workerId: workerConfig.WORKER_ID,
    heartbeatIntervalMs: workerConfig.HEARTBEAT_INTERVAL_MS,
    leaseDurationMs: workerConfig.LEASE_DURATION_MS,
    logger: runLogger,
    onStopRequested: (reason) => {
      runLogger.info({ reason }, 'Stop requested via heartbeat, stopping k6 process');
      void k6Executor.stop(reason);
    },
  });

  heartbeat.start();

  // 7. Background circuit breaker and bucket flusher loop
  const startedAt = new Date();
  const periodicTimer = setInterval(async () => {
    if (!k6Executor.isRunning()) return;

    // Flush any completed bucket to DB
    const bucket = aggregator.flushCurrentBucket();
    if (bucket) {
      await persistMetricBucket(pool, run.id, bucket, runLogger);
    }

    // Evaluate circuit breaker
    const elapsedSeconds = (Date.now() - startedAt.getTime()) / 1000;
    const windowStats = aggregator.getRecentWindowStats(30);
    const totals = aggregator.getGrandTotals();

    const evaluation = evaluateCircuitBreakers(circuitBreakerConfig, {
      totalRequests: totals.totalRequests,
      failedRequests: totals.failedRequests,
      timeouts: totals.timeouts,
      consecutiveTimeouts: totals.consecutiveTimeouts,
      recentErrorRate: windowStats.recentErrorRate,
      recentP95LatencyMs: windowStats.recentP95LatencyMs,
      elapsedSeconds,
    });

    if (evaluation.triggered && !circuitBreakerState.triggered) {
      circuitBreakerState = evaluation;
      runLogger.warn(
        { reason: evaluation.reason, metric: evaluation.metric },
        'Circuit breaker triggered, stopping execution'
      );
      void k6Executor.stop(evaluation.reason ?? 'Circuit breaker triggered');
    }
  }, 2000);

  // 8. Execute k6
  let execResult;
  try {
    execResult = await k6Executor.execute();
  } finally {
    clearInterval(periodicTimer);
    heartbeat.stop();
  }

  const completedAt = new Date();

  // 9. Flush final bucket
  const finalBucket = aggregator.flushCurrentBucket(completedAt);
  if (finalBucket) {
    await persistMetricBucket(pool, run.id, finalBucket, runLogger);
  }

  // 10. Generate Run Report & Findings
  const stopReason = k6Executor.getStopReason();
  const wasStopped = execResult.stoppedGracefully || execResult.timedOut || !!stopReason;

  const report = generateRunReport({
    runId: run.id,
    targetId: run.targetId,
    config: effectiveConfig,
    startedAt,
    completedAt,
    buckets: aggregator.getCompletedBuckets(),
    allLatencies: aggregator.getAllLatencies(),
    totals: aggregator.getGrandTotals(),
    circuitBreakerState,
    stopReason,
    wasStopped,
  });

  // Adjust outcome if k6 failed with non-zero exit code without stop request
  let finalOutcome = report.outcome;
  let finalState = report.summary.finalState as 'completed' | 'aborted' | 'failed';

  if (!wasStopped && execResult.exitCode !== 0 && execResult.exitCode !== null) {
    finalState = 'failed';
    finalOutcome = 'error';
  }

  // 11. Persist Findings
  await persistFindings(pool, report.findings, runLogger);

  // 12. Update final run record in test_runs
  const finalClient = await pool.connect();
  try {
    await finalClient.query(
      `UPDATE test_runs
       SET state = $1,
           outcome = $2,
           stop_reason = $3,
           summary = $4,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $5;`,
      [
        finalState,
        finalOutcome,
        stopReason,
        JSON.stringify(report.summary),
        run.id,
      ]
    );

    // 13. Release worker
    await finalClient.query(
      `UPDATE workers
       SET status = 'idle',
           current_run_id = NULL,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $1;`,
      [workerConfig.WORKER_ID]
    );
  } finally {
    finalClient.release();
  }

  // 14. Clean up ephemeral run artifact files after DB persistence
  try {
    await rm(execResult.artifactsDir, { recursive: true, force: true });
  } catch (cleanupErr) {
    runLogger.warn({ err: cleanupErr, artifactsDir: execResult.artifactsDir }, 'Failed to clean up run artifacts directory');
  }

  runLogger.info(
    { finalState, outcome: finalOutcome, stopReason },
    'Test run finished and finalized'
  );

  return {
    runId: run.id,
    finalState,
    outcome: finalOutcome,
    stopReason,
  };
}
