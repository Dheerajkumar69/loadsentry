import { z } from 'zod';

export const StageConfigSchema = z.object({
  duration: z.string(),
  target: z.number().int().min(0),
});

export const ThresholdsSchema = z.object({
  p95_latency_ms: z.number().min(0).default(2000),
  p99_latency_ms: z.number().min(0).default(5000),
  max_error_rate: z.number().min(0).max(1).default(0.05),
});

export const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);

export const ScenarioEndpointSchema = z.object({
  path: z.string().startsWith('/'),
  method: HttpMethodSchema.default('GET'),
  weight: z.number().min(0.01).max(100).default(1),
  expectedStatus: z.array(z.number().int().min(100).max(599)).optional(),
  headers: z.record(z.string()).optional(),
  body: z.string().max(65536).optional(),
});

export const EffectiveRunConfigSchema = z.object({
  targetUrl: z.string().url(),
  method: HttpMethodSchema.default('GET'),
  headers: z.record(z.string()).optional(),
  body: z.string().max(65536).optional(),
  endpoints: z.array(ScenarioEndpointSchema).min(1).max(20).optional(),
  profileType: z.enum(['smoke', 'fixed_rate', 'gradual_load']).or(z.string()),
  ratePerSecond: z.number().min(0.1),
  durationSeconds: z.number().int().min(1),
  maxVUs: z.number().int().min(1),
  maxIterations: z.number().int().min(1).optional(),
  expectedStatus: z.number().int().min(100).max(599).default(200),
  stages: z.array(StageConfigSchema).optional(),
  connectTimeoutMs: z.number().int().min(100).default(10000),
  requestTimeoutMs: z.number().int().min(100).default(30000),
  thresholds: ThresholdsSchema,
});

export type HttpMethod = z.infer<typeof HttpMethodSchema>;
export type ScenarioEndpoint = z.infer<typeof ScenarioEndpointSchema>;
export type StageConfig = z.infer<typeof StageConfigSchema>;
export type Thresholds = z.infer<typeof ThresholdsSchema>;

export interface EffectiveRunConfig {
  targetUrl: string;
  method: HttpMethod;
  headers?: Record<string, string> | undefined;
  body?: string | undefined;
  endpoints?: ScenarioEndpoint[] | undefined;
  profileType: 'smoke' | 'fixed_rate' | 'gradual_load' | string;
  ratePerSecond: number;
  durationSeconds: number;
  maxVUs: number;
  maxIterations?: number | undefined;
  expectedStatus: number;
  stages?: StageConfig[] | undefined;
  connectTimeoutMs?: number | undefined;
  requestTimeoutMs?: number | undefined;
  thresholds: Thresholds;
}


/**
 * Generates a k6 JavaScript test script from the effective run configuration.
 *
 * CRITICAL SAFETY REQUIREMENT:
 * User-supplied parameters (like target URL) are NEVER interpolated directly
 * into executable script code. They are supplied through k6 __ENV variables.
 */
export function generateK6Script(config: EffectiveRunConfig): string {
  const profileType = config.profileType;

  // Build scenarios configuration
  let scenariosConfig: Record<string, unknown>;

  if (profileType === 'smoke') {
    const smokeDuration = `${Math.min(config.durationSeconds, 30)}s`;
    const smokeVUs = Math.min(config.maxVUs, 2);
    scenariosConfig = {
      smoke_scenario: {
        executor: 'constant-arrival-rate',
        rate: 1,
        timeUnit: '1s',
        duration: smokeDuration,
        preAllocatedVUs: Math.max(1, smokeVUs),
        maxVUs: smokeVUs,
      },
    };
  } else if (profileType === 'gradual_load' || profileType === 'gradual-load') {
    let stages = config.stages;
    if (!stages || stages.length === 0) {
      const total = config.durationSeconds;
      const rampUp = Math.max(5, Math.floor(total * 0.3));
      const hold = Math.max(5, Math.floor(total * 0.4));
      const rampDown = Math.max(5, total - rampUp - hold);
      const targetRate = Math.max(1, Math.round(config.ratePerSecond));

      stages = [
        { duration: `${rampUp}s`, target: targetRate },
        { duration: `${hold}s`, target: targetRate },
        { duration: `${rampDown}s`, target: 0 },
      ];
    }

    scenariosConfig = {
      gradual_scenario: {
        executor: 'ramping-arrival-rate',
        startRate: 1,
        timeUnit: '1s',
        preAllocatedVUs: Math.max(1, Math.min(config.maxVUs, 5)),
        maxVUs: config.maxVUs,
        stages: stages.map((s) => ({ duration: s.duration, target: s.target })),
      },
    };
  } else {
    // fixed_rate / baseline / default
    const rate = Math.max(1, Math.round(config.ratePerSecond));
    scenariosConfig = {
      fixed_rate_scenario: {
        executor: 'constant-arrival-rate',
        rate,
        timeUnit: '1s',
        duration: `${config.durationSeconds}s`,
        preAllocatedVUs: Math.max(1, Math.min(config.maxVUs, 5)),
        maxVUs: config.maxVUs,
      },
    };
  }

  const thresholdsConfig: Record<string, string[]> = {
    http_req_duration: [
      `p(95)<${config.thresholds.p95_latency_ms}`,
      `p(99)<${config.thresholds.p99_latency_ms}`,
    ],
    http_req_failed: [
      `rate<${config.thresholds.max_error_rate}`,
    ],
  };

  const optionsJson = JSON.stringify(
    {
      scenarios: scenariosConfig,
      thresholds: thresholdsConfig,
      discardResponseBodies: true,
      noConnectionReuse: false,
    },
    null,
    2
  );

  return `// LoadSentry generated k6 execution script
// Generated securely - all dynamic parameters passed via __ENV

import http from 'k6/http';
import exec from 'k6/execution';
import { check } from 'k6';

export const options = ${optionsJson};

const targetUrl = __ENV.TARGET_URL;
const httpMethod = __ENV.HTTP_METHOD || 'GET';
const baseHeaders = __ENV.HTTP_HEADERS_JSON ? JSON.parse(__ENV.HTTP_HEADERS_JSON) : {};
const authHeaders = __ENV.AUTH_HEADERS_JSON ? JSON.parse(__ENV.AUTH_HEADERS_JSON) : {};
const defaultBody = __ENV.HTTP_BODY || null;
const endpoints = __ENV.ENDPOINTS_JSON ? JSON.parse(__ENV.ENDPOINTS_JSON) : null;
const expectedStatus = parseInt(__ENV.EXPECTED_STATUS || '200', 10);
const requestTimeoutMs = parseInt(__ENV.REQUEST_TIMEOUT_MS || '30000', 10);
const maxIterations = parseInt(__ENV.MAX_ITERATIONS || '0', 10);
const requestTimeout = \`\${requestTimeoutMs}ms\`;

function pickWeightedEndpoint(list) {
  if (!list || list.length === 0) return null;
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    total += (list[i].weight || 1);
  }
  let r = Math.random() * total;
  for (let i = 0; i < list.length; i++) {
    r -= (list[i].weight || 1);
    if (r <= 0) return list[i];
  }
  return list[list.length - 1];
}

function resolveUrl(baseUrl, path) {
  try {
    const idx = baseUrl.indexOf('/', baseUrl.indexOf('://') + 3);
    const origin = idx === -1 ? baseUrl : baseUrl.slice(0, idx);
    return origin + path;
  } catch (_) {
    return baseUrl;
  }
}

export default function () {
  if (maxIterations > 0 && exec.scenario.iterationInTest >= maxIterations) {
    exec.test.abort('MAX_TOTAL_REQUESTS reached');
    return;
  }

  const ep = pickWeightedEndpoint(endpoints);
  const reqMethod = ep ? (ep.method || 'GET') : httpMethod;
  const reqUrl = ep ? resolveUrl(targetUrl, ep.path) : targetUrl;
  const reqBody = ep && ep.body !== undefined ? ep.body : defaultBody;
  const mergedHeaders = Object.assign({}, baseHeaders, ep && ep.headers ? ep.headers : {}, authHeaders);
  const allowedStatuses = ep && Array.isArray(ep.expectedStatus) && ep.expectedStatus.length > 0
    ? ep.expectedStatus
    : [expectedStatus];

  const params = {
    redirects: 0,
    timeout: requestTimeout,
    headers: mergedHeaders,
    tags: {
      expected_status: String(allowedStatuses[0]),
      endpoint: ep ? ep.path : 'default',
      method: reqMethod,
    },
  };

  const payload = (reqMethod === 'GET' || reqMethod === 'HEAD') ? null : reqBody;
  const res = http.request(reqMethod, reqUrl, payload, params);

  check(res, {
    'status is expected': (r) => allowedStatuses.indexOf(r.status) !== -1,
  });
}
`;
}
