import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import {
  pgTable,
  text,
  integer,
  real,
  boolean,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

// Minimal inline schema definitions for worker operations

export const testRuns = pgTable('test_runs', {
  id: text('id').primaryKey(),
  profileId: text('profile_id'),
  profileVersion: integer('profile_version'),
  targetId: text('target_id').notNull(),
  initiatedBy: text('initiated_by'),
  environment: text('environment').notNull().default('development'),
  state: text('state').notNull().default('draft'),
  outcome: text('outcome'),
  stopReason: text('stop_reason'),
  workerId: text('worker_id'),
  configSnapshot: jsonb('config_snapshot').$type<Record<string, unknown>>().notNull(),
  effectiveLimits: jsonb('effective_limits').$type<Record<string, unknown>>().notNull(),
  summary: jsonb('summary').$type<Record<string, unknown>>(),
  productionConfirmed: boolean('production_confirmed').notNull().default(false),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  targetIdIdx: index('runs_target_id_idx').on(table.targetId),
  stateIdx: index('runs_state_idx').on(table.state),
  createdAtIdx: index('runs_created_at_idx').on(table.createdAt),
}));

export const runMetrics = pgTable('run_metrics', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull().references(() => testRuns.id, { onDelete: 'cascade' }),
  bucketTimestamp: timestamp('bucket_timestamp', { withTimezone: true }).notNull(),
  virtualUsers: real('virtual_users'),
  requestsPerSecond: real('requests_per_second'),
  p50LatencyMs: real('p50_latency_ms'),
  p90LatencyMs: real('p90_latency_ms'),
  p95LatencyMs: real('p95_latency_ms'),
  p99LatencyMs: real('p99_latency_ms'),
  minLatencyMs: real('min_latency_ms'),
  maxLatencyMs: real('max_latency_ms'),
  errorRatePct: real('error_rate_pct'),
  totalRequests: integer('total_requests').notNull().default(0),
  successfulRequests: integer('successful_requests').notNull().default(0),
  failedRequests: integer('failed_requests').notNull().default(0),
  bytesReceived: real('bytes_received').notNull().default(0),
  bytesSent: real('bytes_sent').notNull().default(0),
  timeouts: integer('timeouts').notNull().default(0),
  statusCodes: jsonb('status_codes').$type<Record<string, number>>(),
  workerCpuPct: real('worker_cpu_pct'),
  workerMemoryMb: real('worker_memory_mb'),
}, (table) => ({
  runIdIdx: index('metrics_run_id_idx').on(table.runId),
  timestampIdx: index('metrics_timestamp_idx').on(table.bucketTimestamp),
}));

export const runFindings = pgTable('run_findings', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull().references(() => testRuns.id, { onDelete: 'cascade' }),
  severity: text('severity').notNull(),
  category: text('category').notNull(),
  confidence: text('confidence').notNull(),
  title: text('title').notNull(),
  evidence: text('evidence').notNull(),
  recommendation: text('recommendation').notNull(),
  affectedEndpoint: text('affected_endpoint'),
  affectedStage: text('affected_stage'),
  status: text('status').notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  runIdIdx: index('findings_run_id_idx').on(table.runId),
}));

export const workers = pgTable('workers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').notNull().default('offline'),
  version: text('version').notNull(),
  capabilities: jsonb('capabilities').$type<string[]>().notNull().default([] as unknown as string[]),
  currentRunId: text('current_run_id'),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  maxConcurrentRuns: integer('max_concurrent_runs').notNull().default(1),
  maxVirtualUsers: integer('max_virtual_users').notNull().default(5),
  maxMemoryMb: integer('max_memory_mb').notNull().default(512),
  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const schema = {
  testRuns,
  runMetrics,
  runFindings,
  workers,
  systemSettings,
};

export type Schema = typeof schema;
export type WorkerDatabase = ReturnType<typeof drizzle<Schema>>;

let poolInstance: pg.Pool | null = null;
let dbInstance: WorkerDatabase | null = null;

export function initDb(databaseUrl: string): { pool: pg.Pool; db: WorkerDatabase } {
  if (poolInstance && dbInstance) {
    return { pool: poolInstance, db: dbInstance };
  }

  poolInstance = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  dbInstance = drizzle(poolInstance, { schema });
  return { pool: poolInstance, db: dbInstance };
}

export function getDb(): { pool: pg.Pool; db: WorkerDatabase } {
  if (!poolInstance || !dbInstance) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return { pool: poolInstance, db: dbInstance };
}

export async function closeDb(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
