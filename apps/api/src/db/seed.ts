import { fileURLToPath } from 'url';
import { connectDatabase, Database } from './connection.js';
import * as schema from './schema.js';

try { process.loadEnvFile?.('.env'); } catch {}
try { process.loadEnvFile?.('../../.env'); } catch {}

export const defaultThresholds = {
  p95_latency_ms: 1000,
  p99_latency_ms: 2000,
  min_success_rate: 0.99,
  max_error_rate: 0.01,
  max_timeout_rate: 0.01,
};

export const defaultCircuitBreaker = {
  error_rate_threshold: 0.05,
  error_rate_window_s: 30,
  latency_threshold_ms: 5000,
  latency_window_s: 30,
  consecutive_timeout_limit: 10,
};

export const builtinProfiles = [
  {
    name: 'Smoke Test',
    profileType: 'smoke',
    description: 'Low-rate sanity check. 1 req/s for 30 seconds.',
    configuration: {
      ratePerSecond: 1,
      durationSeconds: 30,
      maxVUs: 2,
      expectedStatus: 200,
      thresholds: { p95_latency_ms: 1000, max_error_rate: 0.01 },
    },
    version: 1,
    isBuiltin: true,
  },
  {
    name: 'Fixed Rate Test',
    profileType: 'fixed_rate',
    description: 'Stable load at configured rate. Operator selects rate and duration.',
    configuration: {
      ratePerSecond: 2,
      durationSeconds: 60,
      maxVUs: 5,
      expectedStatus: 200,
      thresholds: { p95_latency_ms: 1000, max_error_rate: 0.05 },
    },
    version: 1,
    isBuiltin: true,
  },
  {
    name: 'Gradual Load Test',
    profileType: 'gradual_load',
    description: 'Ramp up load in stages to find performance limits.',
    configuration: {
      stages: [
        { duration: '15s', target: 1 },
        { duration: '30s', target: 3 },
        { duration: '15s', target: 0 },
      ],
      maxVUs: 5,
      expectedStatus: 200,
      thresholds: { p95_latency_ms: 2000, max_error_rate: 0.10 },
    },
    version: 1,
    isBuiltin: true,
  },
];

export async function seed(target?: string | Database): Promise<void> {
  let database: Database;
  let poolToClose: { end: () => Promise<void> } | null = null;

  if (typeof target === 'string' || !target) {
    const url =
      target ||
      process.env.DATABASE_URL ||
      'postgresql://loadsentry:loadsentry_dev@localhost:5432/loadsentry';
    database = await connectDatabase(url);
    if ('$client' in database && typeof (database.$client as any)?.end === 'function') {
      poolToClose = database.$client as { end: () => Promise<void> };
    }
  } else {
    database = target;
  }

  console.log('Seeding built-in test profiles...');

  for (const profile of builtinProfiles) {
    await database
      .insert(schema.testProfiles)
      .values(profile)
      .onConflictDoUpdate({
        target: schema.testProfiles.name,
        set: {
          profileType: profile.profileType,
          description: profile.description,
          configuration: profile.configuration,
          version: profile.version,
          isBuiltin: profile.isBuiltin,
          updatedAt: new Date(),
        },
      });
    console.log(`✓ Seeded profile: ${profile.name}`);
  }

  console.log('Seeding complete.');

  if (poolToClose) {
    await poolToClose.end();
  }
}

// Check if running directly via CLI (e.g. npx tsx src/db/seed.ts)
const currentFile = fileURLToPath(import.meta.url);
const scriptArg = process.argv[1];
const invokedFile = scriptArg ? fileURLToPath(new URL(`file://${scriptArg}`).href) : null;
const isDirectRun = Boolean(
  scriptArg && (
    (invokedFile !== null && invokedFile === currentFile) ||
    scriptArg.endsWith('seed.ts') ||
    scriptArg.endsWith('seed.js')
  )
);

if (isDirectRun) {
  seed().catch((err) => {
    console.error('Seed execution failed:', err);
    process.exit(1);
  });
}
