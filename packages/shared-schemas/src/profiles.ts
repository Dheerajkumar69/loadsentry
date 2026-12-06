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

export const EndpointSchema = z.object({
  path: z.string().startsWith('/'),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  expectedStatus: z.array(z.number().int().min(100).max(599)).default([200]),
  weight: z.number().min(0).max(1).default(1),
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

export type ProfileType = z.infer<typeof ProfileTypeSchema>;
export type TrafficLimits = z.infer<typeof TrafficLimitsSchema>;
export type Threshold = z.infer<typeof ThresholdSchema>;
export type Endpoint = z.infer<typeof EndpointSchema>;
export type CreateProfileBody = z.infer<typeof CreateProfileBodySchema>;
export type Profile = z.infer<typeof ProfileSchema>;
