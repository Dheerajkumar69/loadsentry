import { z } from 'zod';

export const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  TRUST_PROXY: z.coerce.boolean().default(false),

  // Database
  DATABASE_URL: z.string().url(),

  // Security
  SESSION_SECRET: z.string().min(32),
  WORKER_SECRET: z.string().min(32),
  JOB_MANIFEST_SECRET: z.string().min(32),
  CREDENTIALS_ENCRYPTION_KEY: z.string().min(32).optional(),

  // Safety policy
  ALLOW_PRIVATE_TARGETS: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  MAX_VIRTUAL_USERS: z.coerce.number().int().min(1).max(500).default(5),
  MAX_REQUESTS_PER_SECOND: z.coerce.number().min(0.1).max(500).default(5),
  MAX_DURATION_SECONDS: z.coerce.number().int().min(10).max(86400).default(60),
  MAX_TOTAL_REQUESTS: z.coerce.number().int().min(1).max(1000000).default(300),
  MAX_CONCURRENT_TESTS: z.coerce.number().int().min(1).max(10).default(1),
  MAX_DEPLOYMENT_VUS: z.coerce.number().int().min(1).max(2000).optional(),
  MAX_DEPLOYMENT_RPS: z.coerce.number().min(0.1).max(2000).optional(),

  // CORS & Cookies
  DASHBOARD_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
    .optional(),

  // Data Retention (0 disables pruning for that table)
  METRICS_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(30),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(90),
  RETENTION_INTERVAL_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  // Initial admin setup
  SETUP_SECRET: z.string().min(16).optional(),
  INITIAL_ADMIN_EMAIL: z.string().email().optional(),
  INITIAL_ADMIN_PASSWORD: z.string().min(12).optional(),

  // Fixture URL (development only)
  FIXTURE_URL: z.string().url().optional(),
}).transform((data) => ({
  ...data,
  COOKIE_SECURE: data.COOKIE_SECURE ?? data.DASHBOARD_ORIGIN.startsWith('https://'),
}));

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(): Config {
  const result = ConfigSchema.safeParse(process.env);
  if (!result.success) {
    console.error('❌ Configuration validation failed:');
    console.error(result.error.format());
    process.exit(1);
  }
  return result.data;
}
