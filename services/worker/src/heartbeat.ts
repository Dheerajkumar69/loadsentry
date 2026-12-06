import type pg from 'pg';
import type { Logger } from 'pino';

export interface HeartbeatOptions {
  pool: pg.Pool;
  runId: string;
  workerId: string;
  heartbeatIntervalMs: number;
  leaseDurationMs: number;
  logger: Logger;
  onStopRequested?: ((reason: string) => void) | undefined;
}

export interface HeartbeatPulseResult {
  shouldStop: boolean;
  stopReason: string | null;
}

export class HeartbeatManager {
  private readonly pool: pg.Pool;
  private readonly runId: string;
  private readonly workerId: string;
  private readonly heartbeatIntervalMs: number;
  private readonly leaseDurationMs: number;
  private readonly logger: Logger;
  private readonly onStopRequested?: ((reason: string) => void) | undefined;


  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private consecutiveErrors = 0;

  constructor(options: HeartbeatOptions) {
    this.pool = options.pool;
    this.runId = options.runId;
    this.workerId = options.workerId;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs;
    this.leaseDurationMs = options.leaseDurationMs;
    this.logger = options.logger.child({ component: 'heartbeat', runId: options.runId });
    this.onStopRequested = options.onStopRequested;
  }

  /**
   * Starts the periodic heartbeat timer.
   */
  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    this.timer = setInterval(async () => {
      try {
        const result = await this.pulse();
        if (result.shouldStop) {
          this.logger.info(
            { reason: result.stopReason },
            'Heartbeat detected stop condition, triggering stop'
          );
          this.stop();
          this.onStopRequested?.(result.stopReason ?? 'Stop requested');
        }
      } catch (err) {
        this.consecutiveErrors += 1;
        this.logger.error(
          { err, consecutiveErrors: this.consecutiveErrors },
          'Error during heartbeat pulse'
        );
      }
    }, this.heartbeatIntervalMs);
  }

  /**
   * Stops the heartbeat timer.
   */
  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Executes a single heartbeat pulse immediately.
   */
  public async pulse(): Promise<HeartbeatPulseResult> {
    const client = await this.pool.connect();
    try {
      // 1. Update lease and heartbeat on the run, returning current stop_reason and state
      const runRes = await client.query<{
        stop_reason: string | null;
        state: string;
      }>(
        `UPDATE test_runs
         SET last_heartbeat_at = NOW(),
             lease_expires_at = NOW() + ($1 || ' milliseconds')::interval,
             updated_at = NOW()
         WHERE id = $2 AND worker_id = $3
         RETURNING stop_reason, state;`,
        [this.leaseDurationMs, this.runId, this.workerId]
      );

      // 2. Update worker heartbeat
      await client.query(
        `UPDATE workers
         SET last_heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE id = $1;`,
        [this.workerId]
      );

      this.consecutiveErrors = 0;

      const runRow = runRes.rows[0];
      if (!runRow) {
        this.logger.warn('Heartbeat update affected 0 rows - run may have been reassigned or removed');
        return { shouldStop: true, stopReason: 'Run no longer assigned to this worker' };
      }

      // Check if stop_reason was populated or run moved to 'stopping'
      if (runRow.stop_reason) {
        return { shouldStop: true, stopReason: runRow.stop_reason };
      }

      if (runRow.state === 'stopping') {
        return { shouldStop: true, stopReason: 'Run state changed to stopping' };
      }

      // 3. Check system_settings for emergency_stop
      try {
        const settingsRes = await client.query<{ value: unknown }>(
          `SELECT value FROM system_settings WHERE key = 'emergency_stop' LIMIT 1;`
        );
        const setting = settingsRes.rows[0];
        if (setting && setting.value) {
          const val = setting.value as Record<string, unknown> | boolean;
          const isEmergency =
            val === true ||
            (typeof val === 'object' && val !== null && (
              (val as Record<string, unknown>)['active'] === true ||
              (val as Record<string, unknown>)['enabled'] === true
            ));

          if (isEmergency) {
            return {
              shouldStop: true,
              stopReason: 'Emergency stop activated via system settings',
            };
          }
        }
      } catch {
        // system_settings table might not be initialized yet; ignore
      }

      return { shouldStop: false, stopReason: null };
    } finally {
      client.release();
    }
  }
}
