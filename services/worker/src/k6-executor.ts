import { spawn, type ChildProcess } from 'child_process';
import { mkdir, writeFile, open, stat } from 'fs/promises';
import { join } from 'path';
import type { Logger } from 'pino';

export interface K6ExecutionOptions {
  runId: string;
  scriptContent: string;
  k6BinaryPath: string;
  artifactsDir: string;
  targetUrl: string;
  method?: string | undefined;
  headers?: Record<string, string> | undefined;
  authHeaders?: Record<string, string> | undefined;
  body?: string | undefined;
  endpoints?: unknown[] | undefined;
  expectedStatus: number;
  requestTimeoutMs: number;
  maxIterations?: number | undefined;
  maxArtifactSizeMb?: number | undefined;
  egressProxyUrl?: string | undefined;
  maxDurationSeconds: number;
  gracefulStopTimeoutMs: number;
  forceKillTimeoutMs: number;
  logger: Logger;
  onMetricLine?: (line: string) => void;
}

export interface K6ExecutionResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationMs: number;
  timedOut: boolean;
  stoppedGracefully: boolean;
  stopReason: string | null;
  artifactsDir: string;
  scriptPath: string;
  metricsPath: string;
  summaryPath: string;
  stdout: string;
  stderr: string;
}

export class K6Executor {
  private readonly options: K6ExecutionOptions;
  private readonly logger: Logger;
  private childProcess: ChildProcess | null = null;
  private active = false;
  private wasStopped = false;
  private stopReason: string | null = null;
  private timedOut = false;
  private tailInterval: NodeJS.Timeout | null = null;
  private timeoutTimer: NodeJS.Timeout | null = null;
  private fileOffset = 0;
  private lineBuffer = '';

  constructor(options: K6ExecutionOptions) {
    this.options = options;
    this.logger = options.logger.child({ component: 'k6-executor', runId: options.runId });
  }

  public isRunning(): boolean {
    return this.active;
  }

  public getStopReason(): string | null {
    return this.stopReason;
  }

  /**
   * Executes k6 inside an isolated artifact directory with sanitized environment.
   */
  public async execute(): Promise<K6ExecutionResult> {
    const {
      runId,
      scriptContent,
      k6BinaryPath,
      artifactsDir,
      targetUrl,
      method,
      headers,
      authHeaders,
      body,
      endpoints,
      expectedStatus,
      requestTimeoutMs,
      maxIterations,
      maxArtifactSizeMb,
      egressProxyUrl,
      maxDurationSeconds,
      onMetricLine,
    } = this.options;

    const runDir = join(artifactsDir, runId);
    await mkdir(runDir, { recursive: true });

    const scriptPath = join(runDir, 'test.js');
    const metricsPath = join(runDir, 'metrics.json');
    const summaryPath = join(runDir, 'summary.json');

    await writeFile(scriptPath, scriptContent, 'utf-8');

    // Strict environment variable isolation
    const sanitizedEnv: Record<string, string> = {
      PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
      HOME: '/tmp',
      TMPDIR: '/tmp',
      TARGET_URL: targetUrl,
      EXPECTED_STATUS: String(expectedStatus),
      REQUEST_TIMEOUT_MS: String(requestTimeoutMs),
    };

    if (maxIterations && maxIterations > 0) {
      sanitizedEnv['MAX_ITERATIONS'] = String(maxIterations);
    }
    if (method) {
      sanitizedEnv['HTTP_METHOD'] = method;
    }
    if (headers && Object.keys(headers).length > 0) {
      sanitizedEnv['HTTP_HEADERS_JSON'] = JSON.stringify(headers);
    }
    if (authHeaders && Object.keys(authHeaders).length > 0) {
      sanitizedEnv['AUTH_HEADERS_JSON'] = JSON.stringify(authHeaders);
    }
    if (body !== undefined && body !== null) {
      sanitizedEnv['HTTP_BODY'] = body;
    }
    if (endpoints && endpoints.length > 0) {
      sanitizedEnv['ENDPOINTS_JSON'] = JSON.stringify(endpoints);
    }

    if (egressProxyUrl) {
      sanitizedEnv['HTTP_PROXY'] = egressProxyUrl;
      sanitizedEnv['HTTPS_PROXY'] = egressProxyUrl;
      sanitizedEnv['http_proxy'] = egressProxyUrl;
      sanitizedEnv['https_proxy'] = egressProxyUrl;
      sanitizedEnv['NO_PROXY'] = '';
      sanitizedEnv['no_proxy'] = '';
    }

    const argv = [
      'run',
      '--out',
      `json=${metricsPath}`,
      '--summary-export',
      summaryPath,
      scriptPath,
    ];

    this.logger.info(
      { k6BinaryPath, argv, runDir },
      'Spawning k6 execution child process'
    );

    const startTime = Date.now();
    let stdoutData = '';
    let stderrData = '';

    return new Promise<K6ExecutionResult>((resolve) => {
      let resolved = false;

      const finish = async (
        exitCode: number | null,
        signal: NodeJS.Signals | null
      ) => {
        if (resolved) return;
        resolved = true;
        this.active = false;

        if (this.timeoutTimer) {
          clearTimeout(this.timeoutTimer);
          this.timeoutTimer = null;
        }

        if (this.tailInterval) {
          clearInterval(this.tailInterval);
          this.tailInterval = null;
        }

        // Drain any remaining lines in metrics file
        await this.drainMetricsFile(metricsPath, onMetricLine);

        // Write stdout and stderr to files
        try {
          await writeFile(join(runDir, 'stdout.log'), stdoutData, 'utf-8');
          await writeFile(join(runDir, 'stderr.log'), stderrData, 'utf-8');
        } catch (err) {
          this.logger.warn({ err }, 'Failed to persist stdout/stderr logs');
        }

        const durationMs = Date.now() - startTime;
        this.logger.info(
          { exitCode, signal, durationMs, timedOut: this.timedOut, wasStopped: this.wasStopped },
          'k6 execution child process terminated'
        );

        resolve({
          exitCode,
          signal,
          durationMs,
          timedOut: this.timedOut,
          stoppedGracefully: this.wasStopped,
          stopReason: this.stopReason,
          artifactsDir: runDir,
          scriptPath,
          metricsPath,
          summaryPath,
          stdout: stdoutData,
          stderr: stderrData,
        });
      };

      try {
        const child = spawn(k6BinaryPath, argv, {
          shell: false,
          env: sanitizedEnv,
          cwd: runDir,
        });

        this.childProcess = child;
        this.active = true;

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutData += chunk.toString('utf-8');
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrData += chunk.toString('utf-8');
        });

        child.on('error', (err) => {
          this.logger.error({ err }, 'Failed to spawn k6 child process');
          stderrData += `\nProcess spawn error: ${err.message}`;
          void finish(1, null);
        });

        child.on('close', (code, signal) => {
          void finish(code, signal);
        });

        // Set max execution timeout timer (+ 15s grace margin for startup/shutdown)
        const timeoutMs = (maxDurationSeconds + 15) * 1000;
        this.timeoutTimer = setTimeout(() => {
          if (this.active) {
            this.logger.warn('Execution reached maximum duration timeout, terminating process');
            this.timedOut = true;
            void this.stop('Execution reached maximum duration timeout');
          }
        }, timeoutMs);

        // Start tailing the metrics.json file and enforcing artifact disk bounds
        const maxArtifactBytes = (maxArtifactSizeMb ?? 100) * 1024 * 1024;
        this.tailInterval = setInterval(async () => {
          if (!this.active) return;
          try {
            const fileStats = await stat(metricsPath);
            if (fileStats.size > maxArtifactBytes) {
              this.logger.warn(
                { sizeBytes: fileStats.size, maxArtifactBytes },
                'Artifact metrics.json exceeded size cap; aborting k6 execution'
              );
              void this.stop(`Artifact size exceeded ${maxArtifactSizeMb ?? 100} MB limit`);
              return;
            }
            await this.readNewMetrics(metricsPath, onMetricLine);
          } catch {
            // File might not exist yet during initial startup
          }
        }, 250);
      } catch (err) {
        this.logger.error({ err }, 'Synchronous exception launching k6');
        stderrData += `\nLaunch error: ${String(err)}`;
        void finish(1, null);
      }
    });
  }

  /**
   * Gracefully stops the k6 process with SIGTERM, escalating to SIGKILL if necessary.
   */
  public async stop(reason: string = 'Stop requested'): Promise<void> {
    if (!this.active || !this.childProcess) {
      return;
    }

    this.wasStopped = true;
    this.stopReason = reason;
    const pid = this.childProcess.pid;

    this.logger.info(
      { pid, reason, gracefulTimeoutMs: this.options.gracefulStopTimeoutMs },
      'Initiating graceful stop of k6 process via SIGTERM'
    );

    try {
      this.childProcess.kill('SIGTERM');
    } catch (err) {
      this.logger.warn({ err }, 'SIGTERM dispatch failed');
    }

    // Wait for graceful exit or escalate to SIGKILL
    const gracefulTimeoutMs = this.options.gracefulStopTimeoutMs;
    const forceKillTimeoutMs = this.options.forceKillTimeoutMs;

    await new Promise<void>((resolve) => {
      let isDone = false;

      const killTimer = setTimeout(() => {
        if (!this.active || isDone) {
          resolve();
          return;
        }

        this.logger.warn(
          { pid },
          'k6 process did not exit after graceful stop timeout; sending SIGKILL'
        );

        try {
          this.childProcess?.kill('SIGKILL');
        } catch (err) {
          this.logger.error({ err }, 'SIGKILL dispatch failed');
        }

        // Give SIGKILL forceKillTimeoutMs
        setTimeout(() => {
          isDone = true;
          resolve();
        }, forceKillTimeoutMs);
      }, gracefulTimeoutMs);

      // Check if child process has already finished
      const checkInterval = setInterval(() => {
        if (!this.active || isDone) {
          clearInterval(checkInterval);
          clearTimeout(killTimer);
          isDone = true;
          resolve();
        }
      }, 100);
    });
  }

  private async readNewMetrics(
    filePath: string,
    onMetricLine?: (line: string) => void
  ): Promise<void> {
    let fileHandle;
    try {
      fileHandle = await open(filePath, 'r');
      const stat = await fileHandle.stat();
      if (stat.size <= this.fileOffset) {
        return;
      }

      const bytesToRead = stat.size - this.fileOffset;
      const buffer = Buffer.alloc(bytesToRead);
      const { bytesRead } = await fileHandle.read(buffer, 0, bytesToRead, this.fileOffset);
      this.fileOffset += bytesRead;

      const chunk = this.lineBuffer + buffer.toString('utf-8', 0, bytesRead);
      const lines = chunk.split('\n');

      // The last element is either empty (if ended with newline) or incomplete line
      this.lineBuffer = lines.pop() ?? '';

      if (onMetricLine) {
        for (const line of lines) {
          if (line.trim()) {
            onMetricLine(line);
          }
        }
      }
    } finally {
      if (fileHandle) {
        await fileHandle.close();
      }
    }
  }

  private async drainMetricsFile(
    filePath: string,
    onMetricLine?: (line: string) => void
  ): Promise<void> {
    try {
      await this.readNewMetrics(filePath, onMetricLine);
      if (this.lineBuffer.trim() && onMetricLine) {
        onMetricLine(this.lineBuffer);
        this.lineBuffer = '';
      }
    } catch {
      // Ignore if file doesn't exist
    }
  }
}
