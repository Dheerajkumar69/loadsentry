import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import dns from 'node:dns/promises';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  testRuns,
  targets,
  testProfiles,
  runMetrics,
  runFindings,
  auditEvents,
  systemSettings,
  type TestRun,
  type Target,
} from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { isPrivateAddress } from '../lib/url-validator.js';
import crypto from 'node:crypto';
import {
  isBlockedAddress,
  signRunManifest,
  TargetCredentialsSchema,
  encryptCredentials,
  redactSensitiveData,
  type TargetCredentials,
} from '@loadsentry/safety-policy';
import {
  generateHtmlReport,
  generateCsvReport,
  generateSummaryCsv,
  extractBucketMetrics,
} from '../lib/report-generator.js';
import { validateRunHttpConfig } from '../lib/request-validator.js';

interface PreviewRunBody {
  targetId: string;
  profileId?: string;
  path?: string;
  ratePerSecond?: number;
  durationSeconds?: number;
  maxVUs?: number;
  expectedStatus?: number | number[];
  thresholds?: {
    p95_latency_ms?: number;
    p99_latency_ms?: number;
    max_error_rate?: number;
  };
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  endpoints?: Array<{
    path: string;
    method?: string;
    weight?: number;
    expectedStatus?: number[];
    headers?: Record<string, string>;
    body?: string;
  }>;
  confirmProductionRisk?: boolean;
  // Dashboard sends these nested under `config`
  config?: {
    path?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    endpoints?: PreviewRunBody['endpoints'];
    ratePerSecond?: number;
    durationSeconds?: number;
    maxVUs?: number;
    expectedStatus?: number | number[];
    thresholds?: PreviewRunBody['thresholds'];
    stages?: PreviewRunBody['stages'];
  };
  stages?: Array<{ duration: string; target: number }>;
}

interface CreateRunBody extends PreviewRunBody {
  idempotencyKey?: string;
  rps?: number; // Dashboard sends rps instead of ratePerSecond
  credentials?: TargetCredentials;
}

interface ListRunsQuery {
  page?: number;
  limit?: number;
  targetId?: string;
  state?: string;
  outcome?: string;
}

interface StopRunBody {
  reason?: string;
}

interface CompareRunBody {
  baselineRunId: string;
}

interface StagePlan {
  stages: Array<{ duration: string; target: number }>;
  totalDurationSeconds: number;
  totalRequests: number;
  peakRps: number;
}

function parseDurationSeconds(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (/^\d+s$/.test(s)) return parseInt(s.slice(0, -1), 10);
    if (/^\d+m$/.test(s)) return parseInt(s.slice(0, -1), 10) * 60;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    const m = /^(\d+)m\s*(\d+)s$/.exec(s);
    if (m) return parseInt(m[1]!, 10) * 60 + parseInt(m[2]!, 10);
  }
  return NaN;
}

/** Returns null when stages are supplied but invalid; undefined when absent. */
function normalizeStages(
  raw: unknown,
  maxRps: number,
  maxDurationSeconds: number
): StagePlan | null | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const stages: StagePlan['stages'] = [];
  let totalDurationSeconds = 0;
  let totalRequests = 0;
  let peakRps = 0;

  for (const stage of raw) {
    const rec = (stage ?? {}) as Record<string, unknown>;
    const duration = parseDurationSeconds(rec['duration'] ?? rec['durationSeconds']);
    const target = Number(rec['target'] ?? rec['rps'] ?? 0);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(target) || target < 0) {
      return null;
    }
    const clampedTarget = Math.min(target, maxRps);
    stages.push({ duration: `${duration}s`, target: clampedTarget });
    totalDurationSeconds += duration;
    totalRequests += Math.round(clampedTarget * duration);
    peakRps = Math.max(peakRps, clampedTarget);
  }

  if (totalDurationSeconds > maxDurationSeconds) return null;
  return { stages, totalDurationSeconds, totalRequests, peakRps };
}

function isPathAuthorized(requestPath: string, authorizedPaths: unknown): boolean {
  const allowedPaths =
    Array.isArray(authorizedPaths) && authorizedPaths.length > 0
      ? authorizedPaths.filter((p): p is string => typeof p === 'string')
      : ['/'];
  const normalized = requestPath.startsWith('/') ? requestPath : `/${requestPath}`;

  return allowedPaths.some((allowed) => {
    if (allowed === '/') return true;
    const base = allowed.endsWith('/') ? allowed.slice(0, -1) : allowed;
    return normalized === base || normalized.startsWith(`${base}/`) || normalized.startsWith(`${base}?`);
  });
}

function isVerificationCurrent(target: Target): boolean {
  if (target.verificationStatus !== 'verified') return false;
  return !target.verificationExpiresAt || target.verificationExpiresAt.getTime() > Date.now();
}

function isLocalDevelopmentHost(hostname: string): boolean {
  return (
    isPrivateAddress(hostname) ||
    hostname === 'fixture' ||
    hostname === 'loadsentry-fixture' ||
    hostname.endsWith('.localhost')
  );
}

async function checkHostnameResolvesPublic(hostname: string): Promise<string | null> {
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    if (addresses.length === 0) return `DNS resolution returned no addresses for ${hostname}`;
    for (const addr of addresses) {
      const check = isBlockedAddress(addr.address);
      if (check.blocked) {
        return `Hostname ${hostname} resolves to blocked address ${addr.address} (${check.reason})`;
      }
    }
    return null;
  } catch {
    return `DNS resolution failed for ${hostname}`;
  }
}

export async function runRoutes(
  fastify: FastifyInstance,
  _opts: FastifyPluginOptions
): Promise<void> {
  // All run routes require authentication
  fastify.addHook('preHandler', requireAuth);
  fastify.addHook('preHandler', async (request, reply) => {
    const isReadOnlyCompute =
      request.method === 'POST' &&
      (request.url.endsWith('/preview') || request.url.endsWith('/compare'));
    if (
      request.method !== 'GET' &&
      !isReadOnlyCompute &&
      request.user &&
      !['admin', 'operator'].includes(request.user.role)
    ) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Viewer role is read-only' },
      });
    }
  });

  /**
   * Helper: checks if emergency stop is currently active.
   */
  async function isEmergencyStopActive(): Promise<{ active: boolean; reason: string | null }> {
    const [setting] = await fastify.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'emergency_stop'))
      .limit(1);

    if (!setting) return { active: false, reason: null };
    const val = setting.value as { active?: boolean; reason?: string };
    return { active: Boolean(val?.active), reason: val?.reason ?? null };
  }

  /**
   * Helper: checks if there is any active test run globally.
   */
  async function getActiveRunCount(): Promise<number> {
    const [res] = await fastify.db
      .select({ count: sql<string>`count(*)` })
      .from(testRuns)
      .where(inArray(testRuns.state, ['starting', 'running', 'stopping']));
    return parseInt(res?.count ?? '0', 10);
  }

  /**
   * POST /api/v1/runs/preview
   * Validates target, calculates effective workload and budget limits, returns preview.
   */
  fastify.post(
    '/preview',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            targetId: { type: 'string' },
            profileId: { type: 'string' },
            path: { type: 'string' },
            ratePerSecond: { type: 'number', minimum: 0.1 },
            durationSeconds: { type: 'integer', minimum: 5 },
            maxVUs: { type: 'integer', minimum: 1 },
            expectedStatus: {},
            thresholds: { type: 'object' },
            stages: { type: 'array' },
            config: { type: 'object' },
            confirmProductionRisk: { type: 'boolean' },
          },
          required: ['targetId'],
        },
      },
    },
    async (request: FastifyRequest<{ Body: PreviewRunBody }>, reply: FastifyReply) => {
      const db = fastify.db;
      const config = fastify.config;
      const body = request.body;

      // Flatten nested `config` object sent by the dashboard
      const flatBody = {
        ...body,
        ...(body.config ?? {}),
      };

      // 1. Fetch target
      const [target] = await db.select().from(targets).where(and(eq(targets.id, body.targetId), isNull(targets.deletedAt))).limit(1);
      if (!target) {
        return reply.status(404).send({
          error: { code: 'TARGET_NOT_FOUND', message: 'The specified target does not exist' },
        });
      }

      // 2. Fetch profile if provided, else fallback to default Smoke Test
      let profile = null;
      if (body.profileId) {
        const [found] = await db.select().from(testProfiles).where(eq(testProfiles.id, body.profileId)).limit(1);
        profile = found;
      }
      if (!profile) {
        const [defaultProfile] = await db
          .select()
          .from(testProfiles)
          .where(eq(testProfiles.profileType, 'smoke'))
          .limit(1);
        profile = defaultProfile;
      }

      const warnings: string[] = [];
      let canLaunch = true;

      // 3. Verification check — external public domains require ownership verification
      const isProduction = target.environment === 'production' || target.environment === 'staging';
      const requiresVerification = isProduction || !isLocalDevelopmentHost(target.hostname);
      if (requiresVerification && !isVerificationCurrent(target)) {
        warnings.push(`Target ${target.hostname} is not verified or its verification expired. Domain ownership must be verified before testing.`);
        canLaunch = false;
      }

      // Development target security check
      if (target.environment === 'development' && !config.ALLOW_PRIVATE_TARGETS && isPrivateAddress(target.hostname)) {
        warnings.push('Private target testing is disabled in current deployment configuration.');
        canLaunch = false;
      }

      // Defense-in-depth: resolve the hostname now so rebinding/private DNS is rejected early.
      if (!config.ALLOW_PRIVATE_TARGETS && config.NODE_ENV !== 'test' && !isLocalDevelopmentHost(target.hostname)) {
        const dnsError = await checkHostnameResolvesPublic(target.hostname);
        if (dnsError) {
          warnings.push(dnsError);
          canLaunch = false;
        }
      }

      // 4. Emergency stop check
      const emergencyStop = await isEmergencyStopActive();
      if (emergencyStop.active) {
        warnings.push(`Emergency stop is active: ${emergencyStop.reason || 'No reason provided'}`);
        canLaunch = false;
      }

      // 5. Active run concurrency check (global + per-target lock)
      const activeCount = await getActiveRunCount();
      if (activeCount >= config.MAX_CONCURRENT_TESTS) {
        warnings.push(
          `Global concurrent run limit (${config.MAX_CONCURRENT_TESTS}) reached. Another test run is currently active.`
        );
        canLaunch = false;
      }
      const [targetActive] = await db
        .select({ count: sql<string>`count(*)` })
        .from(testRuns)
        .where(
          and(
            eq(testRuns.targetId, target.id),
            inArray(testRuns.state, ['queued', 'starting', 'running', 'stopping'])
          )
        );
      if (parseInt(targetActive?.count ?? '0', 10) > 0) {
        warnings.push('This target already has an active or queued test run (per-target concurrency limit is 1).');
        canLaunch = false;
      }

      // 6. Calculate workload limits — flatten nested config sent by the dashboard
      const profileConfig = (profile?.configuration ?? {}) as Record<string, any>;
      const rawStages = flatBody.stages ?? profileConfig.stages;
      const stagePlan = normalizeStages(
        rawStages,
        config.MAX_REQUESTS_PER_SECOND,
        config.MAX_DURATION_SECONDS
      );
      if (rawStages !== undefined && stagePlan === null) {
        warnings.push('Stage configuration is invalid or exceeds the deployment duration ceiling.');
        canLaunch = false;
      }

      const requestedRps = stagePlan?.peakRps ?? flatBody.ratePerSecond ?? profileConfig.ratePerSecond ?? 1;
      const requestedDuration = stagePlan?.totalDurationSeconds ?? flatBody.durationSeconds ?? profileConfig.durationSeconds ?? 30;
      const requestedVUs = flatBody.maxVUs ?? profileConfig.maxVUs ?? 2;
      const rawExpectedStatus = flatBody.expectedStatus ?? profileConfig.expectedStatus ?? 200;
      const expectedStatus = Array.isArray(rawExpectedStatus) ? rawExpectedStatus[0] : rawExpectedStatus;

      // Clamping to server-enforced safety ceilings
      const effectiveRps = Math.min(requestedRps, config.MAX_REQUESTS_PER_SECOND);
      const effectiveDuration = Math.min(requestedDuration, config.MAX_DURATION_SECONDS);
      const effectiveVUs = Math.min(requestedVUs, config.MAX_VIRTUAL_USERS);

      if (requestedRps > config.MAX_REQUESTS_PER_SECOND) {
        warnings.push(`Requested rate (${requestedRps} rps) clamped to deployment max (${config.MAX_REQUESTS_PER_SECOND} rps).`);
      }
      if (requestedDuration > config.MAX_DURATION_SECONDS) {
        warnings.push(`Requested duration (${requestedDuration}s) clamped to deployment max (${config.MAX_DURATION_SECONDS}s).`);
      }
      if (requestedVUs > config.MAX_VIRTUAL_USERS) {
        warnings.push(`Requested VUs (${requestedVUs}) clamped to deployment max (${config.MAX_VIRTUAL_USERS}).`);
      }

      const totalPlannedRequests = stagePlan?.totalRequests ?? Math.round(effectiveRps * effectiveDuration);
      if (totalPlannedRequests > config.MAX_TOTAL_REQUESTS) {
        warnings.push(
          `Planned total requests (${totalPlannedRequests}) exceeds deployment budget (${config.MAX_TOTAL_REQUESTS}). Workload rejected.`
        );
        canLaunch = false;
      }

      const path = flatBody.path ? (flatBody.path.startsWith('/') ? flatBody.path : `/${flatBody.path}`) : '/';
      if (!isPathAuthorized(path, target.authorizedPaths)) {
        warnings.push(`Path "${path}" is outside the target's authorized path scope.`);
        canLaunch = false;
      }

      const httpValidation = validateRunHttpConfig(
        {
          method: flatBody.method ?? profileConfig.method,
          headers: flatBody.headers ?? profileConfig.headers,
          body: flatBody.body ?? profileConfig.body,
          endpoints: flatBody.endpoints ?? profileConfig.endpoints,
        },
        isPathAuthorized,
        target.authorizedPaths
      );
      if (httpValidation.error) {
        warnings.push(httpValidation.error);
        canLaunch = false;
      }
      const validatedHttp = httpValidation.value ?? { method: 'GET' as const };
      const selectedEndpoints = validatedHttp.endpoints
        ? validatedHttp.endpoints.map((ep) => `${ep.method} ${ep.path} (${ep.weight})`)
        : [`${validatedHttp.method} ${path}`];

      const previewData = {
        profileId: profile?.id ?? '',
        targetId: target.id,
        targetName: target.name,
        normalizedTarget: target.baseUrl,
        environment: target.environment,
        path,
        method: validatedHttp.method,
        verificationStatus: target.verificationStatus,
        estimatedDurationSeconds: effectiveDuration,
        maxVirtualUsers: effectiveVUs,
        maxRequestsPerSecond: effectiveRps,
        maxTotalRequests: totalPlannedRequests,
        selectedEndpoints,
        warnings,
        isProductionTarget: isProduction,
        requiresExplicitConfirmation: isProduction,
        canLaunch,
        canStart: canLaunch,
        requestedWorkload: {
          ratePerSecond: requestedRps,
          durationSeconds: requestedDuration,
          maxVUs: requestedVUs,
        },
        effectiveWorkload: {
          ratePerSecond: effectiveRps,
          durationSeconds: effectiveDuration,
          maxVUs: effectiveVUs,
          expectedStatus,
          ...(stagePlan ? { stages: stagePlan.stages } : {}),
        },
        maxPossibleIterations: totalPlannedRequests,
        requestBudget: config.MAX_TOTAL_REQUESTS,
        duration: effectiveDuration,
        vuCeiling: effectiveVUs,
        applicablePassFailThresholds: flatBody.thresholds ?? profileConfig.thresholds ?? {
          p95_latency_ms: 1000,
          max_error_rate: 0.05,
        },
        applicableAbortThresholds: {
          error_rate_threshold: 0.05,
          latency_threshold_ms: 5000,
          consecutive_timeout_limit: 10,
        },
        egressPolicyStatus: 'active',
      };

      return reply.send(previewData);
    }
  );

  /**
   * POST /api/v1/runs
   * Transactionally creates and queues a new test run with an immutable snapshot.
   */
  fastify.post(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            targetId: { type: 'string' },
            profileId: { type: 'string' },
            path: { type: 'string' },
            ratePerSecond: { type: 'number', minimum: 0.1 },
            rps: { type: 'number', minimum: 0.1 },
            durationSeconds: { type: 'integer', minimum: 5 },
            maxVUs: { type: 'integer', minimum: 1 },
            expectedStatus: {},
            thresholds: { type: 'object' },
            stages: { type: 'array' },
            confirmProductionRisk: { type: 'boolean' },
            idempotencyKey: { type: 'string' },
          },
          required: ['targetId'],
        },
      },
    },
    async (request: FastifyRequest<{ Body: CreateRunBody }>, reply: FastifyReply) => {
      const db = fastify.db;
      const config = fastify.config;
      const user = request.user!;
      const body = request.body;

      // Handle idempotency
      if (body.idempotencyKey) {
        const [existing] = await db
          .select()
          .from(testRuns)
          .where(eq(testRuns.idempotencyKey, body.idempotencyKey))
          .limit(1);
        if (existing) {
          return reply.status(200).send({ run: existing });
        }
      }

      // Check emergency stop
      const emergencyStop = await isEmergencyStopActive();
      if (emergencyStop.active) {
        return reply.status(400).send({
          error: {
            code: 'EMERGENCY_STOP_ACTIVE',
            message: `Cannot launch run: emergency stop is active (${emergencyStop.reason || 'Manual override'})`,
          },
        });
      }

      // Fetch target — filter soft-deleted targets
      const [target] = await db.select().from(targets).where(and(eq(targets.id, body.targetId), isNull(targets.deletedAt))).limit(1);
      if (!target) {
        return reply.status(404).send({
          error: { code: 'TARGET_NOT_FOUND', message: 'Target does not exist' },
        });
      }

      // Verification gate — external public domains require current ownership verification
      const isProduction = target.environment === 'production' || target.environment === 'staging';
      const requiresVerification = isProduction || !isLocalDevelopmentHost(target.hostname);
      if (requiresVerification && !isVerificationCurrent(target)) {
        return reply.status(400).send({
          error: {
            code: 'TARGET_NOT_VERIFIED',
            message: 'Target domain ownership must be verified (and not expired) before running load tests',
          },
        });
      }
      if (isProduction && !body.confirmProductionRisk) {
        return reply.status(400).send({
          error: {
            code: 'CONFIRMATION_REQUIRED',
            message: 'Production targets require explicit risk confirmation (confirmProductionRisk: true)',
          },
        });
      }

      // Development address safety
      if (target.environment === 'development' && !config.ALLOW_PRIVATE_TARGETS) {
        if (isPrivateAddress(target.hostname)) {
          return reply.status(400).send({
            error: {
              code: 'PRIVATE_TARGET_DISALLOWED',
              message: 'Private target testing is prohibited by safety policy',
            },
          });
        }
      }

      // Defense-in-depth: reject hostnames that resolve into blocked ranges before queueing.
      if (!config.ALLOW_PRIVATE_TARGETS && config.NODE_ENV !== 'test' && !isLocalDevelopmentHost(target.hostname)) {
        const dnsError = await checkHostnameResolvesPublic(target.hostname);
        if (dnsError) {
          return reply.status(400).send({
            error: { code: 'HOSTNAME_BLOCKED', message: dnsError },
          });
        }
      }

      // Fetch profile
      let profile = null;
      if (body.profileId) {
        const [found] = await db.select().from(testProfiles).where(eq(testProfiles.id, body.profileId)).limit(1);
        profile = found;
      }
      if (!profile) {
        const [defaultProfile] = await db
          .select()
          .from(testProfiles)
          .where(eq(testProfiles.profileType, 'smoke'))
          .limit(1);
        profile = defaultProfile;
      }

      if (!profile) {
        return reply.status(400).send({
          error: { code: 'PROFILE_NOT_FOUND', message: 'No valid test profile available' },
        });
      }

      // Calculate effective workload — accept `rps` as alias for `ratePerSecond` (dashboard compat)
      const profileConfig = (profile.configuration ?? {}) as Record<string, any>;
      const rawStages = body.stages ?? profileConfig.stages;
      const stagePlan = normalizeStages(
        rawStages,
        config.MAX_REQUESTS_PER_SECOND,
        config.MAX_DURATION_SECONDS
      );
      if (rawStages !== undefined && stagePlan === null) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_STAGES',
            message: 'Stage configuration is invalid or exceeds the deployment duration ceiling',
          },
        });
      }

      const rawRps = stagePlan?.peakRps ?? body.ratePerSecond ?? body.rps ?? profileConfig.ratePerSecond ?? 1;
      const rawDuration = stagePlan?.totalDurationSeconds ?? body.durationSeconds ?? profileConfig.durationSeconds ?? 30;
      const rawVUs = body.maxVUs ?? profileConfig.maxVUs ?? 2;
      const rawExpectedStatus = body.expectedStatus ?? profileConfig.expectedStatus ?? 200;
      const expectedStatus = Array.isArray(rawExpectedStatus) ? (rawExpectedStatus as number[])[0] : rawExpectedStatus;

      const effectiveRps = Math.min(rawRps, config.MAX_REQUESTS_PER_SECOND);
      const effectiveDuration = Math.min(rawDuration, config.MAX_DURATION_SECONDS);
      const effectiveVUs = Math.min(rawVUs, config.MAX_VIRTUAL_USERS);
      const totalPlanned = stagePlan?.totalRequests ?? Math.round(effectiveRps * effectiveDuration);

      if (totalPlanned > config.MAX_TOTAL_REQUESTS) {
        return reply.status(400).send({
          error: {
            code: 'REQUEST_BUDGET_EXCEEDED',
            message: `Workload requires ${totalPlanned} requests, exceeding budget ceiling of ${config.MAX_TOTAL_REQUESTS}`,
          },
        });
      }

      const path = body.path ? (body.path.startsWith('/') ? body.path : `/${body.path}`) : '/';
      if (!isPathAuthorized(path, target.authorizedPaths)) {
        return reply.status(403).send({
          error: {
            code: 'PATH_NOT_AUTHORIZED',
            message: `Path "${path}" is outside the target's authorized path scope`,
          },
        });
      }

      const httpValidation = validateRunHttpConfig(
        {
          method: body.method ?? body.config?.method ?? profileConfig.method,
          headers: body.headers ?? body.config?.headers ?? profileConfig.headers,
          body: body.body ?? body.config?.body ?? profileConfig.body,
          endpoints: body.endpoints ?? body.config?.endpoints ?? profileConfig.endpoints,
        },
        isPathAuthorized,
        target.authorizedPaths
      );
      if (httpValidation.error || !httpValidation.value) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_HTTP_CONFIG',
            message: httpValidation.error ?? 'Invalid HTTP request configuration',
          },
        });
      }
      const validatedHttp = httpValidation.value;
      const targetUrl = `${target.baseUrl.replace(/\/$/, '')}${path}`;

      const thresholds = body.thresholds ?? profileConfig.thresholds ?? {
        p95_latency_ms: 1000,
        max_error_rate: 0.05,
      };

      const requestedConfig = {
        targetId: target.id,
        targetUrl,
        path,
        method: validatedHttp.method,
        ...(validatedHttp.headers ? { headers: validatedHttp.headers } : {}),
        ...(validatedHttp.body !== undefined ? { body: validatedHttp.body } : {}),
        ...(validatedHttp.endpoints ? { endpoints: validatedHttp.endpoints } : {}),
        ratePerSecond: rawRps,
        durationSeconds: rawDuration,
        maxVUs: rawVUs,
        expectedStatus,
        thresholds,
        ...(stagePlan ? { stages: stagePlan.stages } : {}),
      };

      const effectiveConfig = {
        targetId: target.id,
        targetUrl,
        path,
        method: validatedHttp.method,
        ...(validatedHttp.headers ? { headers: validatedHttp.headers } : {}),
        ...(validatedHttp.body !== undefined ? { body: validatedHttp.body } : {}),
        ...(validatedHttp.endpoints ? { endpoints: validatedHttp.endpoints } : {}),
        profileType: profile.profileType,
        ratePerSecond: effectiveRps,
        durationSeconds: effectiveDuration,
        maxVUs: effectiveVUs,
        expectedStatus,
        thresholds,
        ...(stagePlan ? { stages: stagePlan.stages } : {}),
        connectTimeoutMs: 10000,
        requestTimeoutMs: 30000,
        maxIterations: totalPlanned,
      };

      const effectiveLimits = {
        maxRequestsPerSecond: config.MAX_REQUESTS_PER_SECOND,
        maxDurationSeconds: config.MAX_DURATION_SECONDS,
        maxVirtualUsers: config.MAX_VIRTUAL_USERS,
        maxTotalRequests: config.MAX_TOTAL_REQUESTS,
      };

      // Resolve encrypted credentials (run-level override or target-level default)
      let encryptedCredentials: string | null = target.encryptedCredentials ?? null;
      if (body.credentials !== undefined && body.credentials !== null) {
        if (!config.CREDENTIALS_ENCRYPTION_KEY) {
          return reply.status(400).send({
            error: {
              code: 'CREDENTIALS_KEY_NOT_CONFIGURED',
              message: 'CREDENTIALS_ENCRYPTION_KEY must be configured on the server to use run credentials',
            },
          });
        }
        const credParse = TargetCredentialsSchema.safeParse(body.credentials);
        if (!credParse.success) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_CREDENTIALS',
              message: credParse.error.issues[0]?.message ?? 'Invalid credentials payload',
            },
          });
        }
        encryptedCredentials = encryptCredentials(credParse.data, config.CREDENTIALS_ENCRYPTION_KEY);
      }

      // Transactional check and queue insert
      let newRun: TestRun;
      try {
        newRun = await db.transaction(async (tx) => {
          const activeRuns = await tx
            .select({
              id: testRuns.id,
              targetId: testRuns.targetId,
              effectiveConfig: testRuns.effectiveConfig,
            })
            .from(testRuns)
            .where(inArray(testRuns.state, ['queued', 'starting', 'running', 'stopping']));

          if (activeRuns.length >= config.MAX_CONCURRENT_TESTS) {
            throw new Error('MAX_CONCURRENT_RUNS_REACHED');
          }

          if (activeRuns.some((r) => r.targetId === target.id)) {
            throw new Error('TARGET_CONCURRENT_RUN_ACTIVE');
          }

          // Aggregate deployment-wide VU & RPS budget check across concurrent runs
          const maxDeploymentVus =
            config.MAX_DEPLOYMENT_VUS ?? config.MAX_VIRTUAL_USERS * config.MAX_CONCURRENT_TESTS;
          const maxDeploymentRps =
            config.MAX_DEPLOYMENT_RPS ?? config.MAX_REQUESTS_PER_SECOND * config.MAX_CONCURRENT_TESTS;
          const activeVUs = activeRuns.reduce((sum, r) => {
            const cfg = (r.effectiveConfig ?? {}) as Record<string, unknown>;
            return sum + (typeof cfg.maxVUs === 'number' ? cfg.maxVUs : 0);
          }, 0);
          const activeRps = activeRuns.reduce((sum, r) => {
            const cfg = (r.effectiveConfig ?? {}) as Record<string, unknown>;
            return sum + (typeof cfg.ratePerSecond === 'number' ? cfg.ratePerSecond : 0);
          }, 0);

          if (activeVUs + effectiveVUs > maxDeploymentVus || activeRps + effectiveRps > maxDeploymentRps) {
            throw new Error('DEPLOYMENT_BUDGET_EXCEEDED');
          }

          const runId = crypto.randomUUID();
          const manifestSignature = signRunManifest(
            {
              runId,
              targetId: target.id,
              effectiveConfig,
              effectiveLimits,
            },
            config.JOB_MANIFEST_SECRET
          );

          const inserted = await tx
            .insert(testRuns)
            .values({
              id: runId,
              targetId: target.id,
              profileId: profile.id,
              profileVersion: profile.version,
              createdBy: user.id,
              initiatedBy: user.id,
              environment: target.environment,
              state: 'queued',
              requestedConfig,
              effectiveConfig,
              configSnapshot: effectiveConfig,
              effectiveLimits,
              manifestSignature,
              encryptedCredentials,
              idempotencyKey: body.idempotencyKey || null,
              queuedAt: new Date(),
            })
            .returning();

          const run = inserted[0];
          if (!run) {
            throw new Error('FAILED_TO_INSERT_RUN');
          }

          await tx.insert(auditEvents).values({
            actorId: user.id,
            action: 'run.queued',
            targetType: 'test_run',
            runId: run.id,
            metadata: { targetUrl, effectiveConfig: redactSensitiveData(effectiveConfig) },
          });

          return run;
        });
      } catch (err: any) {
        if (err.message === 'MAX_CONCURRENT_RUNS_REACHED') {
          return reply.status(409).send({
            error: {
              code: 'MAX_CONCURRENT_RUNS_REACHED',
              message: `Concurrent run limit (${config.MAX_CONCURRENT_TESTS}) reached.`,
            },
          });
        }
        if (err.message === 'TARGET_CONCURRENT_RUN_ACTIVE') {
          return reply.status(409).send({
            error: {
              code: 'TARGET_CONCURRENT_RUN_ACTIVE',
              message: 'Target already has an active or queued test run. Per-target concurrency limit is 1.',
            },
          });
        }
        if (err.message === 'DEPLOYMENT_BUDGET_EXCEEDED') {
          return reply.status(409).send({
            error: {
              code: 'DEPLOYMENT_BUDGET_EXCEEDED',
              message: 'Aggregate deployment VU or RPS budget across concurrent runs would be exceeded.',
            },
          });
        }
        request.log.error({ err }, 'Failed to create test run transactionally');
        throw err;
      }

        // Format run matching frontend interface (strip encryptedCredentials)
        const { encryptedCredentials: _omittedCreds, ...safeRun } = newRun;
        const formattedRun = {
          ...safeRun,
          targetName: target.name,
          createdAt: newRun.createdAt.toISOString(),
          queuedAt: newRun.queuedAt ? newRun.queuedAt.toISOString() : null,
          startedAt: newRun.startedAt ? newRun.startedAt.toISOString() : null,
          completedAt: newRun.completedAt ? newRun.completedAt.toISOString() : null,
          scheduledAt: newRun.queuedAt ? newRun.queuedAt.toISOString() : null,
          effectiveLimits,
        };

        return reply.status(201).send({ run: formattedRun });
    }
  );

  /**
   * GET /api/v1/runs
   * Returns paginated list of test runs.
   */
  fastify.get(
    '/',
    async (request: FastifyRequest<{ Querystring: ListRunsQuery }>, reply: FastifyReply) => {
      const db = fastify.db;
      const { page = 1, limit = 20, targetId, state, outcome } = request.query || {};
      const offset = (page - 1) * limit;

      const conditions = [];
      if (targetId) conditions.push(eq(testRuns.targetId, targetId));
      if (state) conditions.push(eq(testRuns.state, state));
      if (outcome) conditions.push(eq(testRuns.outcome, outcome));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [countRes] = await db
        .select({ count: sql<string>`count(*)` })
        .from(testRuns)
        .where(whereClause);

      const total = parseInt(countRes?.count ?? '0', 10);

      const rows = await db
        .select({
          run: testRuns,
          targetName: targets.name,
          targetHostname: targets.hostname,
        })
        .from(testRuns)
        .leftJoin(targets, eq(testRuns.targetId, targets.id))
        .where(whereClause)
        .orderBy(desc(testRuns.createdAt))
        .limit(limit)
        .offset(offset);

      const runs = rows.map(({ run, targetName }) => ({
        ...run,
        targetName: targetName ?? 'Unknown Target',
        createdAt: run.createdAt.toISOString(),
        queuedAt: run.queuedAt ? run.queuedAt.toISOString() : null,
        startedAt: run.startedAt ? run.startedAt.toISOString() : null,
        completedAt: run.completedAt ? run.completedAt.toISOString() : null,
        scheduledAt: run.queuedAt ? run.queuedAt.toISOString() : null,
        effectiveLimits: (run.effectiveLimits as Record<string, unknown>) ?? {},
      }));

      return reply.send({ runs, total, page, limit });
    }
  );

  /**
   * GET /api/v1/runs/:id
   * Returns a single test run with target and profile details.
   */
  fastify.get(
    '/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const db = fastify.db;
      const runId = request.params.id;

      const [res] = await db
        .select({
          run: testRuns,
          targetName: targets.name,
          targetHostname: targets.hostname,
        })
        .from(testRuns)
        .leftJoin(targets, eq(testRuns.targetId, targets.id))
        .where(eq(testRuns.id, runId))
        .limit(1);

      if (!res) {
        return reply.status(404).send({
          error: { code: 'RUN_NOT_FOUND', message: 'Test run does not exist' },
        });
      }

      const formatted = {
        ...res.run,
        targetName: res.targetName ?? 'Unknown Target',
        createdAt: res.run.createdAt.toISOString(),
        queuedAt: res.run.queuedAt ? res.run.queuedAt.toISOString() : null,
        startedAt: res.run.startedAt ? res.run.startedAt.toISOString() : null,
        completedAt: res.run.completedAt ? res.run.completedAt.toISOString() : null,
        scheduledAt: res.run.queuedAt ? res.run.queuedAt.toISOString() : null,
        effectiveLimits: (res.run.effectiveLimits as Record<string, unknown>) ?? {},
      };

      return reply.send({ run: formatted });
    }
  );

  /**
   * POST /api/v1/runs/:id/stop
   * Idempotently cancels or requests graceful termination of an active run.
   */
  fastify.post(
    '/:id/stop',
    async (
      request: FastifyRequest<{ Params: { id: string }; Body: StopRunBody }>,
      reply: FastifyReply
    ) => {
      const db = fastify.db;
      const user = request.user!;
      const runId = request.params.id;
      const reason = request.body?.reason?.trim() || 'Stopped by operator from dashboard';

      const [run] = await db.select().from(testRuns).where(eq(testRuns.id, runId)).limit(1);
      if (!run) {
        return reply.status(404).send({
          error: { code: 'RUN_NOT_FOUND', message: 'Test run does not exist' },
        });
      }

      // If already terminal, return existing state (idempotent)
      if (['completed', 'failed', 'aborted', 'interrupted'].includes(run.state)) {
        return reply.send({ run });
      }

      if (run.state === 'queued') {
        // Queued run can be directly aborted without worker intervention
        const [updated] = await db
          .update(testRuns)
          .set({
            state: 'aborted',
            outcome: 'aborted',
            stopReason: reason,
            completedAt: new Date(),
            finishedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(testRuns.id, runId))
          .returning();

        await db.insert(auditEvents).values({
          actorId: user.id,
          action: 'run.aborted',
          targetType: 'test_run',
          runId,
          metadata: { reason, previousState: 'queued' },
        });

        return reply.send({ run: updated });
      }

      // For starting or running states, signal stopping
      const [stoppingRun] = await db
        .update(testRuns)
        .set({
          state: 'stopping',
          stopReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(testRuns.id, runId))
        .returning();

      await db.insert(auditEvents).values({
        actorId: user.id,
        action: 'run.stop_requested',
        targetType: 'test_run',
        runId,
        metadata: { reason, previousState: run.state },
      });

      return reply.send({ run: stoppingRun });
    }
  );

  /**
   * GET /api/v1/runs/:id/metrics
   * Supports polling and real-time Server-Sent Events (SSE) streaming with reconnection.
   */
  fastify.get(
    '/:id/metrics',
    async (request: FastifyRequest<{ Params: { id: string }; Querystring: { stream?: string; since?: string } }>, reply: FastifyReply) => {
      const db = fastify.db;
      const runId = request.params.id;
      const acceptsSse = request.headers.accept?.includes('text/event-stream');
      const wantsStream = request.query.stream === 'true' || acceptsSse;

      // Verify run exists
      const [run] = await db.select().from(testRuns).where(eq(testRuns.id, runId)).limit(1);
      if (!run) {
        return reply.status(404).send({
          error: { code: 'RUN_NOT_FOUND', message: 'Test run does not exist' },
        });
      }

      // Handle Server-Sent Events (SSE)
      if (wantsStream) {
        reply.raw.setHeader('Content-Type', 'text/event-stream');
        reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
        reply.raw.setHeader('Connection', 'keep-alive');
        reply.raw.setHeader('X-Accel-Buffering', 'no');
        reply.raw.flushHeaders?.();

        let lastSentTimestamp = request.query.since ? new Date(request.query.since) : new Date(0);
        let active = true;

        request.raw.on('close', () => {
          active = false;
        });

        const interval = setInterval(async () => {
          if (!active) {
            clearInterval(interval);
            return;
          }

          try {
            // Check current run status
            const [currentRun] = await db.select().from(testRuns).where(eq(testRuns.id, runId)).limit(1);

            // Fetch any newer metric buckets
            const rawMetrics = await db
              .select()
              .from(runMetrics)
              .where(
                and(
                  eq(runMetrics.runId, runId),
                  sql`${runMetrics.bucketStart} > ${lastSentTimestamp.toISOString()}`
                )
              )
              .orderBy(runMetrics.bucketStart);

            for (const m of rawMetrics) {
              const extracted = extractBucketMetrics(m);
              // Add bucketTimestamp field for dashboard useMetricsStream.ts compatibility (A5 fix)
              const ssePayload = { ...extracted, bucketTimestamp: extracted.timestamp };
              reply.raw.write(`id: ${m.id}\n`);
              reply.raw.write(`event: metric\n`);
              reply.raw.write(`data: ${JSON.stringify(ssePayload)}\n\n`);
              if (extracted.bucketStart > lastSentTimestamp) {
                lastSentTimestamp = extracted.bucketStart;
              }
            }

            // If terminal state reached, send final state event and finish stream
            if (currentRun && ['completed', 'failed', 'aborted', 'interrupted'].includes(currentRun.state)) {
              reply.raw.write(`event: done\n`);
              reply.raw.write(`data: ${JSON.stringify({ state: currentRun.state, outcome: currentRun.outcome })}\n\n`);
              clearInterval(interval);
              reply.raw.end();
            }
          } catch (err) {
            request.log.error({ err }, 'Error in metrics SSE loop');
            clearInterval(interval);
            reply.raw.end();
          }
        }, 1500);

        return;
      }

      // Standard JSON response
      const metricsRows = await db
        .select()
        .from(runMetrics)
        .where(eq(runMetrics.runId, runId))
        .orderBy(runMetrics.bucketStart);

      const buckets = metricsRows.map(extractBucketMetrics);
      return reply.send({ metrics: buckets, run: { id: run.id, state: run.state, outcome: run.outcome } });
    }
  );

  /**
   * GET /api/v1/runs/:id/report
   * Returns complete report in JSON, HTML, CSV, or Summary CSV format.
   */
  fastify.get(
    '/:id/report',
    async (
      request: FastifyRequest<{ Params: { id: string }; Querystring: { format?: string } }>,
      reply: FastifyReply
    ) => {
      const db = fastify.db;
      const runId = request.params.id;
      const format = (request.query.format || 'json').toLowerCase();

      const [run] = await db.select().from(testRuns).where(eq(testRuns.id, runId)).limit(1);
      if (!run) {
        return reply.status(404).send({
          error: { code: 'RUN_NOT_FOUND', message: 'Test run does not exist' },
        });
      }

      const rawMetrics = await db
        .select()
        .from(runMetrics)
        .where(eq(runMetrics.runId, runId))
        .orderBy(runMetrics.bucketStart);

      // 1. HTML Report
      if (format === 'html') {
        const html = generateHtmlReport(run, rawMetrics);
        return reply.type('text/html').send(html);
      }

      // 2. Full CSV Time-series Export
      if (format === 'csv') {
        const csv = generateCsvReport(run, rawMetrics);
        return reply
          .type('text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="loadsentry-run-${run.id}.csv"`)
          .send(csv);
      }

      // 3. Summary CSV Export
      if (format === 'summary-csv') {
        const summaryCsv = generateSummaryCsv(run);
        return reply
          .type('text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="loadsentry-summary-${run.id}.csv"`)
          .send(summaryCsv);
      }

      // 4. Default JSON Report
      const findings = await db.select().from(runFindings).where(eq(runFindings.runId, runId));
      const summary = (run.summary as Record<string, any>) ?? {};
      const buckets = rawMetrics.map(extractBucketMetrics);

      const report = {
        run: {
          id: run.id,
          targetId: run.targetId,
          profileId: run.profileId,
          state: run.state,
          outcome: run.outcome,
          stopReason: run.stopReason,
          startedAt: run.startedAt ? run.startedAt.toISOString() : null,
          completedAt: run.completedAt ? run.completedAt.toISOString() : null,
          createdAt: run.createdAt.toISOString(),
        },
        summary: {
          totalRequests: summary.requests?.total ?? 0,
          successfulRequests: summary.requests?.successful ?? 0,
          failedRequests: summary.requests?.failed ?? 0,
          timeouts: summary.requests?.timeouts ?? 0,
          bytesReceived: summary.throughput?.bytesReceived ?? 0,
          bytesSent: summary.throughput?.bytesSent ?? 0,
          p50LatencyMs: summary.latencies?.p50Ms ?? null,
          p90LatencyMs: summary.latencies?.p90Ms ?? null,
          p95LatencyMs: summary.latencies?.p95Ms ?? null,
          p99LatencyMs: summary.latencies?.p99Ms ?? null,
          minLatencyMs: summary.latencies?.minMs ?? null,
          maxLatencyMs: summary.latencies?.maxMs ?? null,
          errorRatePct: summary.requests?.errorRatePct ?? 0,
          requestsPerSecond: summary.workload?.actualAvgRateRps ?? null,
          statusCodes: summary.statusCodes ?? {},
        },
        thresholdResults: ((summary.thresholdOutcomes ?? summary.thresholdResults ?? []) as Array<Record<string, unknown>>).map((t) => ({ metric: t['metric'], target: t['threshold'] ?? t['target'], actual: t['actual'], passed: t['passed'] })),
        statusCodes: summary.statusCodes ?? {},
        effectiveConfig: redactSensitiveData((run.effectiveConfig as Record<string, unknown>) ?? {}),
        buckets,
        warnings: summary.dataQualityWarnings ?? summary.warnings ?? [],
        findings: findings.map((f) => ({
          severity: f.severity as any,
          category: f.category,
          title: f.title,
          description: f.description || '',
        })),
      };

      return reply.send(report);
    }
  );

  /**
   * POST /api/v1/runs/:id/compare
   * Compares the current run with a baseline run, checking compatibility and calculating deltas.
   */
  fastify.post(
    '/:id/compare',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            baselineRunId: { type: 'string' },
          },
          required: ['baselineRunId'],
        },
      },
    },
    async (
      request: FastifyRequest<{ Params: { id: string }; Body: CompareRunBody }>,
      reply: FastifyReply
    ) => {
      const db = fastify.db;
      const currentRunId = request.params.id;
      const { baselineRunId } = request.body;

      if (currentRunId === baselineRunId) {
        return reply.status(400).send({
          error: { code: 'INVALID_COMPARISON', message: 'Cannot compare a test run with itself' },
        });
      }

      const [currentRun] = await db.select().from(testRuns).where(eq(testRuns.id, currentRunId)).limit(1);
      const [baselineRun] = await db.select().from(testRuns).where(eq(testRuns.id, baselineRunId)).limit(1);

      if (!currentRun || !baselineRun) {
        return reply.status(404).send({
          error: { code: 'RUN_NOT_FOUND', message: 'One or both test runs do not exist' },
        });
      }

      // Check compatibility
      const compatibilityWarnings: string[] = [];
      if (currentRun.targetId !== baselineRun.targetId) {
        compatibilityWarnings.push('Runs executed against different targets; comparison may be invalid.');
      }

      const curConfig = (currentRun.effectiveConfig as Record<string, any>) ?? {};
      const baseConfig = (baselineRun.effectiveConfig as Record<string, any>) ?? {};

      if (curConfig.path !== baseConfig.path) {
        compatibilityWarnings.push(`Different request paths: "${curConfig.path}" vs "${baseConfig.path}".`);
      }
      if (curConfig.ratePerSecond !== baseConfig.ratePerSecond) {
        compatibilityWarnings.push(`Configured rates differ: ${curConfig.ratePerSecond} rps vs ${baseConfig.ratePerSecond} rps.`);
      }
      if (curConfig.durationSeconds !== baseConfig.durationSeconds) {
        compatibilityWarnings.push(`Durations differ: ${curConfig.durationSeconds}s vs ${baseConfig.durationSeconds}s.`);
      }

      const curSummary = (currentRun.summary as Record<string, any>) ?? {};
      const baseSummary = (baselineRun.summary as Record<string, any>) ?? {};

      function calcDelta(curVal: number | null | undefined, baseVal: number | null | undefined) {
        if (curVal == null || baseVal == null) {
          return { current: curVal ?? null, baseline: baseVal ?? null, delta: null, pctDelta: null };
        }
        const delta = Number((curVal - baseVal).toFixed(2));
        let pctDelta: number | null = null;
        if (baseVal !== 0) {
          pctDelta = Number(((delta / baseVal) * 100).toFixed(2));
        } else if (curVal === 0) {
          pctDelta = 0;
        }
        return { current: curVal, baseline: baseVal, delta, pctDelta };
      }

      const comparisons = {
        p50LatencyMs: calcDelta(curSummary.latencies?.p50Ms, baseSummary.latencies?.p50Ms),
        p95LatencyMs: calcDelta(curSummary.latencies?.p95Ms, baseSummary.latencies?.p95Ms),
        p99LatencyMs: calcDelta(curSummary.latencies?.p99Ms, baseSummary.latencies?.p99Ms),
        errorRatePct: calcDelta(curSummary.requests?.errorRatePct, baseSummary.requests?.errorRatePct),
        avgRateRps: calcDelta(curSummary.workload?.actualAvgRateRps, baseSummary.workload?.actualAvgRateRps),
        totalRequests: calcDelta(curSummary.requests?.total, baseSummary.requests?.total),
        successfulRequests: calcDelta(curSummary.requests?.successful, baseSummary.requests?.successful),
        failedRequests: calcDelta(curSummary.requests?.failed, baseSummary.requests?.failed),
      };

      const findings: string[] = [];
      const p95 = comparisons.p95LatencyMs;
      if (p95.delta != null && p95.pctDelta != null) {
        if (p95.delta > 0) {
          findings.push(`P95 latency increased by ${p95.delta} ms (+${p95.pctDelta}%) compared to baseline.`);
        } else if (p95.delta < 0) {
          findings.push(`P95 latency improved by ${Math.abs(p95.delta)} ms (${p95.pctDelta}%) compared to baseline.`);
        } else {
          findings.push('P95 latency was unchanged.');
        }
      }

      const err = comparisons.errorRatePct;
      if (err.delta != null && err.pctDelta != null) {
        if (err.delta > 0) {
          findings.push(`Error rate increased by ${err.delta}% compared to baseline.`);
        } else if (err.delta < 0) {
          findings.push(`Error rate improved by ${Math.abs(err.delta)}% compared to baseline.`);
        } else {
          findings.push('Error rate remained identical between runs.');
        }
      }

      return reply.send({
        baselineRunId,
        currentRunId,
        compatible: compatibilityWarnings.length === 0,
        compatibilityWarnings,
        comparisons,
        findings,
      });
    }
  );
}
