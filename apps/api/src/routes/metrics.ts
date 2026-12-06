import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import { testRuns, workers } from '../db/schema.js';

const LATENCY_BUCKETS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

export async function metricsRoutes(
  fastify: FastifyInstance,
  _options: FastifyPluginOptions
): Promise<void> {
  const { db } = fastify;

  let httpRequestsTotal = 0;
  const bucketCounts = new Array<number>(LATENCY_BUCKETS.length).fill(0);
  let latencySumMs = 0;

  fastify.addHook('onResponse', async (request, reply) => {
    if (request.url === '/metrics') return;
    httpRequestsTotal += 1;
    const elapsed = reply.elapsedTime ?? 0;
    latencySumMs += elapsed;
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      if (elapsed <= LATENCY_BUCKETS[i]!) {
        bucketCounts[i] = (bucketCounts[i] ?? 0) + 1;
      }
    }
  });

  fastify.get('/metrics', async (_request, reply) => {
    const runCounts = await db
      .select({
        state: testRuns.state,
        outcome: testRuns.outcome,
        count: sql<string>`count(*)`,
      })
      .from(testRuns)
      .groupBy(testRuns.state, testRuns.outcome);

    const workerCounts = await db
      .select({
        status: workers.status,
        count: sql<string>`count(*)`,
      })
      .from(workers)
      .groupBy(workers.status);

    let activeRuns = 0;
    let queuedRuns = 0;
    let abortedRuns = 0;

    const lines: string[] = [
      '# HELP loadsentry_runs_total Total test runs by state and outcome',
      '# TYPE loadsentry_runs_total counter',
    ];

    for (const row of runCounts) {
      const count = parseInt(row.count, 10);
      if (['starting', 'running', 'stopping'].includes(row.state)) {
        activeRuns += count;
      }
      if (row.state === 'queued') {
        queuedRuns += count;
      }
      if (row.state === 'aborted') {
        abortedRuns += count;
      }
      lines.push(
        `loadsentry_runs_total{state="${row.state}",outcome="${row.outcome ?? 'none'}"} ${count}`
      );
    }

    lines.push(
      '# HELP loadsentry_runs_active Currently active test runs',
      '# TYPE loadsentry_runs_active gauge',
      `loadsentry_runs_active ${activeRuns}`,
      '# HELP loadsentry_runs_queued Currently queued test runs',
      '# TYPE loadsentry_runs_queued gauge',
      `loadsentry_runs_queued ${queuedRuns}`,
      '# HELP loadsentry_circuit_breaker_aborts_total Total runs aborted by circuit breaker or stop',
      '# TYPE loadsentry_circuit_breaker_aborts_total counter',
      `loadsentry_circuit_breaker_aborts_total ${abortedRuns}`,
      '# HELP loadsentry_workers_total Registered workers by status',
      '# TYPE loadsentry_workers_total gauge'
    );

    for (const w of workerCounts) {
      lines.push(`loadsentry_workers_total{status="${w.status}"} ${parseInt(w.count, 10)}`);
    }

    lines.push(
      '# HELP loadsentry_http_request_duration_ms API HTTP request latency in milliseconds',
      '# TYPE loadsentry_http_request_duration_ms histogram'
    );
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      lines.push(
        `loadsentry_http_request_duration_ms_bucket{le="${LATENCY_BUCKETS[i]}"} ${bucketCounts[i]}`
      );
    }
    lines.push(
      `loadsentry_http_request_duration_ms_bucket{le="+Inf"} ${httpRequestsTotal}`,
      `loadsentry_http_request_duration_ms_sum ${latencySumMs.toFixed(2)}`,
      `loadsentry_http_request_duration_ms_count ${httpRequestsTotal}`
    );

    return reply.type('text/plain; version=0.0.4; charset=utf-8').send(lines.join('\n') + '\n');
  });
}
