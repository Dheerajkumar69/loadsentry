import { z } from 'zod';

export const WorkerConfigSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JOB_MANIFEST_SECRET: z.string().min(32, 'JOB_MANIFEST_SECRET must be at least 32 characters'),
  CREDENTIALS_ENCRYPTION_KEY: z.string().min(32).optional(),
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  WORKER_ID: z.string().default(''),
  POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(30000).default(3000),
  K6_BINARY_PATH: z.string().default('k6'),
  ARTIFACTS_DIR: z.string().default('/tmp/loadsentry-artifacts'),
  MAX_ARTIFACT_SIZE_MB: z.coerce.number().int().min(1).max(2048).default(100),
  EGRESS_PROXY_URL: z.string().optional(),
  // Limits (must match API-side limits)
  MAX_RATE_RPS: z.coerce.number().min(0.1).max(500).default(5),
  MAX_VIRTUAL_USERS: z.coerce.number().int().min(1).max(500).default(10),
  MAX_DURATION_SECONDS: z.coerce.number().int().min(10).max(86400).default(180),
  MAX_TOTAL_REQUESTS: z.coerce.number().int().min(1).max(1000000).default(1000),
  MAX_CONCURRENT_TESTS: z.coerce.number().int().min(1).max(10).default(1),
  HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  LEASE_DURATION_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
  GRACEFUL_STOP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),
  FORCE_KILL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type WorkerConfig = z.infer<typeof WorkerConfigSchema>;

export function loadWorkerConfig(): WorkerConfig {
  const result = WorkerConfigSchema.safeParse(process.env);
  if (!result.success) {
    console.error('Worker configuration validation failed:', JSON.stringify(result.error.format(), null, 2));
    process.exit(1);
  }
  const config = { ...result.data };
  if (!config.WORKER_ID) {
    config.WORKER_ID = `worker-${process.pid}-${Date.now()}`;
  }
  return config;
}
