import { z } from 'zod';

export const ProfileTypeSchema = z.enum([
  'smoke',
  'baseline',
  'gradual-load',
  'stress',
  'spike',
  'soak',
  'recovery',
  'defensive-controls',
  'custom',
]);

export const TrafficLimitsSchema = z.object({
  maxVirtualUsers: z.number().int().min(1).max(100).default(5),
  maxRequestsPerSecond: z.number().min(0.1).max(50).default(5),
  maxDurationSeconds: z.number().int().min(10).max(3600).default(60),
  maxTotalRequests: z.number().int().min(1).max(10000).default(300),
  requestTimeoutMs: z.number().int().min(1000).max(60000).default(10000),
  maxBodySizeBytes: z.number().int().min(1024).max(10485760).default(1048576),
});

export const ThresholdSchema = z.object({
  metric: z.enum(['p95_latency_ms', 'p99_latency_ms', 'error_rate_pct', 'availability_pct', 'timeout_rate_pct']),
  operator: z.enum(['lt', 'lte', 'gt', 'gte']),
  value: z.number(),
  abortOnFailure: z.boolean().default(false),
});

export const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);

export const BLOCKED_HOP_BY_HOP_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

export const HttpHeadersSchema = z
  .record(z.string().min(1).max(128), z.string().max(4096))
  .refine((headers) => Object.keys(headers).length <= 20, {
    message: 'Maximum 20 custom headers allowed',
  })
  .refine(
    (headers) =>
      Object.keys(headers).every((k) => !BLOCKED_HOP_BY_HOP_HEADERS.has(k.toLowerCase())),
    {
      message: 'Hop-by-hop headers (Host, Connection, Content-Length, etc.) are not allowed',
    }
  )
  .refine(
    (headers) =>
      Object.entries(headers).every(
        ([k, v]) => !/[\r\n]/.test(k) && !/[\r\n]/.test(v)
      ),
    {
      message: 'Headers must not contain CR/LF characters',
    }
  );

export const MAX_REQUEST_BODY_BYTES = 65536; // 64 KB

export const HttpBodySchema = z
  .string()
  .refine((val) => Buffer.byteLength(val, 'utf8') <= MAX_REQUEST_BODY_BYTES, {
    message: 'Request body must not exceed 64 KB (65536 bytes)',
  });

export const EndpointSchema = z.object({
  path: z.string().startsWith('/'),
  method: HttpMethodSchema.default('GET'),
  expectedStatus: z.array(z.number().int().min(100).max(599)).default([200]),
  weight: z.number().min(0.01).max(100).default(1),
  headers: HttpHeadersSchema.optional(),
  body: HttpBodySchema.optional(),
  tags: z.array(z.string()).default([]),
});

export const CreateProfileBodySchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  type: ProfileTypeSchema,
  targetId: z.string(),
  endpoints: z.array(EndpointSchema).min(1).max(20),
  trafficLimits: TrafficLimitsSchema.partial().optional(),
  thresholds: z.array(ThresholdSchema).default([]),
  thinkTimeMs: z.number().int().min(0).max(10000).default(1000),
});

export const ProfileSchema = CreateProfileBodySchema.extend({
  id: z.string(),
  version: z.number().int(),
  effectiveLimits: TrafficLimitsSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type HttpMethod = z.infer<typeof HttpMethodSchema>;
export type ProfileType = z.infer<typeof ProfileTypeSchema>;
export type TrafficLimits = z.infer<typeof TrafficLimitsSchema>;
export type Threshold = z.infer<typeof ThresholdSchema>;
export type Endpoint = z.infer<typeof EndpointSchema>;
export type CreateProfileBody = z.infer<typeof CreateProfileBodySchema>;
export type Profile = z.infer<typeof ProfileSchema>;
