import type pg from 'pg';
import type { Logger } from 'pino';

export interface ClaimedRun {
  id: string;
  profileId: string | null;
  profileVersion: number | null;
  targetId: string;
  initiatedBy: string | null;
  environment: string;
  state: string;
  configSnapshot: Record<string, unknown>;
  effectiveLimits: Record<string, unknown>;
  manifestSignature: string | null;
  encryptedCredentials?: string | null;
  startedAt: Date;
  createdAt: Date;
}

/**
 * Transactionally claims the oldest queued test run using SELECT FOR UPDATE SKIP LOCKED.
 * Enforces global concurrency ceiling and strict per-target concurrency lock (1 active run per target).
 */
export async function claimNextJob(
  pool: pg.Pool,
  workerId: string,
  leaseDurationMs: number,
  logger: Logger,
  maxConcurrentTests = 1
): Promise<ClaimedRun | null> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Check global concurrent run limit
    const activeCheckRes = await client.query<{ count: string }>(
      `SELECT count(*) as count
       FROM test_runs
       WHERE state IN ('starting', 'running', 'stopping')
         AND (lease_expires_at IS NULL OR lease_expires_at > NOW());`
    );

    const activeCount = parseInt(activeCheckRes.rows[0]?.count ?? '0', 10);
    if (activeCount >= maxConcurrentTests) {
      await client.query('ROLLBACK');
      return null;
    }

    // 2. Select next queued run with FOR UPDATE SKIP LOCKED, enforcing per-target lock (max 1 active run per target)
    const selectRes = await client.query<{
      id: string;
      profile_id: string | null;
      profile_version: number | null;
      target_id: string;
      initiated_by: string | null;
      environment: string;
      state: string;
      config_snapshot: Record<string, unknown>;
      effective_limits: Record<string, unknown>;
      manifest_signature: string | null;
      encrypted_credentials: string | null;
      created_at: Date;
    }>(
      `SELECT id, profile_id, profile_version, target_id, initiated_by, environment,
              state, config_snapshot, effective_limits, manifest_signature, encrypted_credentials, created_at
       FROM test_runs
       WHERE state = 'queued'
         AND NOT EXISTS (
           SELECT 1 FROM test_runs active
           WHERE active.target_id = test_runs.target_id
             AND active.state IN ('starting', 'running', 'stopping')
             AND (active.lease_expires_at IS NULL OR active.lease_expires_at > NOW())
         )
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED;`
    );

    const candidate = selectRes.rows[0];
    if (!candidate) {
      await client.query('ROLLBACK');
      return null;
    }

    // 3. Update claimed run to 'starting'
    const updateRes = await client.query<{
      id: string;
      profile_id: string | null;
      profile_version: number | null;
      target_id: string;
      initiated_by: string | null;
      environment: string;
      state: string;
      config_snapshot: Record<string, unknown>;
      effective_limits: Record<string, unknown>;
      manifest_signature: string | null;
      encrypted_credentials: string | null;
      started_at: Date;
      created_at: Date;
    }>(
      `UPDATE test_runs
       SET state = 'starting',
           worker_id = $1,
           started_at = NOW(),
           lease_expires_at = NOW() + ($2 || ' milliseconds')::interval,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $3 AND state = 'queued'
       RETURNING id, profile_id, profile_version, target_id, initiated_by, environment,
                 state, config_snapshot, effective_limits, manifest_signature, encrypted_credentials, started_at, created_at;`,
      [workerId, leaseDurationMs, candidate.id]
    );

    const claimed = updateRes.rows[0];
    if (!claimed) {
      await client.query('ROLLBACK');
      return null;
    }

    // 4. Update worker status to 'busy'
    await client.query(
      `UPDATE workers
       SET status = 'busy',
           current_run_id = $1,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $2;`,
      [claimed.id, workerId]
    );

    await client.query('COMMIT');

    logger.info(
      { runId: claimed.id, targetId: claimed.target_id },
      'Successfully claimed queued test run'
    );

    return {
      id: claimed.id,
      profileId: claimed.profile_id,
      profileVersion: claimed.profile_version,
      targetId: claimed.target_id,
      initiatedBy: claimed.initiated_by,
      environment: claimed.environment,
      state: claimed.state,
      configSnapshot: claimed.config_snapshot,
      effectiveLimits: claimed.effective_limits,
      manifestSignature: claimed.manifest_signature,
      encryptedCredentials: claimed.encrypted_credentials ?? null,
      startedAt: claimed.started_at,
      createdAt: claimed.created_at,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    logger.error({ err }, 'Error during transactional job claim');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Reconciles any dangling runs previously claimed by this worker when restarted.
 */
export async function reconcileInterruptedRuns(
  pool: pg.Pool,
  workerId: string,
  logger: Logger
): Promise<number> {
  const client = await pool.connect();
  try {
    const res = await client.query<{ id: string }>(
      `UPDATE test_runs
       SET state = 'interrupted',
           outcome = 'inconclusive',
           stop_reason = 'Worker restarted unexpectedly',
           completed_at = NOW(),
           updated_at = NOW()
       WHERE worker_id = $1 AND state IN ('starting', 'running', 'stopping')
       RETURNING id;`,
      [workerId]
    );

    await client.query(
      `UPDATE workers
       SET status = 'idle',
           current_run_id = NULL,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $1;`,
      [workerId]
    );

    const count = res.rowCount ?? 0;
    if (count > 0) {
      logger.warn(
        { count, runIds: res.rows.map((r) => r.id) },
        'Marked dangling test runs as interrupted on startup'
      );
    }
    return count;
  } finally {
    client.release();
  }
}

/**
 * Transitions any active runs whose worker lease has expired to 'interrupted'
 * and marks stale workers (no heartbeat for > 2 * leaseDurationMs) as 'offline'.
 */
export async function sweepExpiredLeases(
  pool: pg.Pool,
  leaseDurationMs: number,
  logger: Logger
): Promise<{ expiredRuns: number; staleWorkers: number }> {
  const client = await pool.connect();
  try {
    const runsRes = await client.query<{ id: string }>(
      `UPDATE test_runs
       SET state = 'interrupted',
           outcome = 'inconclusive',
           stop_reason = 'Worker lease expired',
           completed_at = NOW(),
           updated_at = NOW()
       WHERE state IN ('starting', 'running', 'stopping')
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at < NOW()
       RETURNING id;`
    );

    const staleThresholdMs = leaseDurationMs * 2;
    const workersRes = await client.query<{ id: string }>(
      `UPDATE workers
       SET status = 'offline',
           current_run_id = NULL,
           updated_at = NOW()
       WHERE status <> 'offline'
         AND (
           (last_heartbeat_at IS NOT NULL AND last_heartbeat_at < NOW() - ($1 || ' milliseconds')::interval)
           OR (last_heartbeat_at IS NULL AND updated_at < NOW() - ($1 || ' milliseconds')::interval)
         )
       RETURNING id;`,
      [staleThresholdMs]
    );

    const expiredRuns = runsRes.rowCount ?? 0;
    const staleWorkers = workersRes.rowCount ?? 0;

    if (expiredRuns > 0 || staleWorkers > 0) {
      logger.warn(
        {
          expiredRuns,
          expiredRunIds: runsRes.rows.map((r) => r.id),
          staleWorkers,
          staleWorkerIds: workersRes.rows.map((w) => w.id),
        },
        'Swept expired run leases and stale workers'
      );
    }

    return { expiredRuns, staleWorkers };
  } finally {
    client.release();
  }
}

/**
 * Upserts worker registration in the workers table.
 */
export async function registerWorker(
  pool: pg.Pool,
  workerId: string,
  maxVUs: number,
  logger: Logger
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO workers (
         id, name, status, version, capabilities, max_concurrent_runs, max_virtual_users, registered_at, updated_at
       )
       VALUES ($1, $1, 'idle', '0.1.0', $2, 1, $3, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE
       SET status = 'idle',
           current_run_id = NULL,
           last_heartbeat_at = NOW(),
           updated_at = NOW();`,
      [workerId, JSON.stringify(['http', 'k6']), maxVUs]
    );
    logger.info({ workerId }, 'Worker registered in database');
  } finally {
    client.release();
  }
}

/**
 * Marks worker as offline when shutting down.
 */
export async function unregisterWorker(
  pool: pg.Pool,
  workerId: string,
  logger: Logger
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE workers
       SET status = 'offline',
           current_run_id = NULL,
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $1;`,
      [workerId]
    );
    logger.info({ workerId }, 'Worker marked offline');
  } catch (err) {
    logger.warn({ err }, 'Failed to mark worker offline');
  } finally {
    client.release();
  }
}
