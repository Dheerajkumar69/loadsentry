import http from 'node:http';
import type pg from 'pg';
import type { Logger } from 'pino';

export function startWorkerMetricsServer(
  pool: pg.Pool,
  port: number,
  workerId: string,
  logger: Logger
): () => Promise<void> {
  const server = http.createServer(async (req, res) => {
    if (req.url !== '/metrics') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    try {
      const workerRes = await pool.query<{ status: string }>(
        'SELECT status FROM workers WHERE id = $1 LIMIT 1;',
        [workerId]
      );
      const runsRes = await pool.query<{ state: string; count: string }>(
        'SELECT state, count(*) as count FROM test_runs WHERE worker_id = $1 GROUP BY state;',
        [workerId]
      );

      const status = workerRes.rows[0]?.status ?? 'unknown';
      const isBusy = status === 'busy' ? 1 : 0;

      const lines = [
        '# HELP loadsentry_worker_busy Whether this worker is currently executing a run',
        '# TYPE loadsentry_worker_busy gauge',
        `loadsentry_worker_busy{worker_id="${workerId}"} ${isBusy}`,
        '# HELP loadsentry_worker_runs_total Runs processed by this worker by state',
        '# TYPE loadsentry_worker_runs_total counter',
      ];
      for (const r of runsRes.rows) {
        lines.push(
          `loadsentry_worker_runs_total{worker_id="${workerId}",state="${r.state}"} ${parseInt(r.count, 10)}`
        );
      }

      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(lines.join('\n') + '\n');
    } catch {
      res.writeHead(500);
      res.end('Internal Error');
    }
  });

  server.listen(port, '0.0.0.0', () => {
    logger.info({ port }, 'Worker Prometheus /metrics server listening');
  });

  return () =>
    new Promise((resolve) => {
      server.close(() => resolve());
    });
}
