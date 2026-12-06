import { z } from 'zod';
import { HttpMethodSchema, HttpHeadersSchema, HttpBodySchema, EndpointSchema } from './profiles.js';

export const RunStateSchema = z.enum([
  'draft',
  'validated',
  'queued',
  'starting',
  'running',
  'stopping',
  'completed',
  'failed',
  'aborted',
  'interrupted',
]);

export const RunOutcomeSchema = z.enum(['pass', 'fail', 'aborted', 'error', 'inconclusive']);

export const CreateRunBodySchema = z.object({
  profileId: z.string(),
  targetId: z.string(),
  confirmProductionRisk: z.boolean().optional(),
  method: HttpMethodSchema.optional(),
  headers: HttpHeadersSchema.optional(),
  body: HttpBodySchema.optional(),
  endpoints: z.array(EndpointSchema).min(1).max(20).optional(),
});

export const RunSchema = z.object({
  id: z.string(),
  profileId: z.string(),
  profileVersion: z.number().int(),
  targetId: z.string(),
  targetName: z.string(),
  environment: z.enum(['development', 'staging', 'production']),
  state: RunStateSchema,
  outcome: RunOutcomeSchema.nullable(),
  stopReason: z.string().nullable(),
  workerId: z.string().nullable(),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  scheduledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  effectiveLimits: z.record(z.unknown()),
});

export const RunPreviewSchema = z.object({
  profileId: z.string(),
  targetId: z.string(),
  estimatedDurationSeconds: z.number(),
  maxVirtualUsers: z.number(),
  maxRequestsPerSecond: z.number(),
  maxTotalRequests: z.number(),
  selectedEndpoints: z.array(z.string()),
  environment: z.string(),
  warnings: z.array(z.string()),
  isProductionTarget: z.boolean(),
  requiresExplicitConfirmation: z.boolean(),
});

// Valid state transitions for the run state machine
export const VALID_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['validated'],
  validated: ['queued', 'draft'],
  queued: ['starting', 'failed'],
  starting: ['running', 'failed', 'interrupted'],
  running: ['stopping', 'completed', 'failed', 'aborted', 'interrupted'],
  stopping: ['completed', 'failed', 'aborted', 'interrupted'],
  completed: [],
  failed: [],
  aborted: [],
  interrupted: [],
} as const;

export function isValidTransition(from: string, to: string): boolean {
  const allowed = VALID_TRANSITIONS[from];
  return allowed !== undefined && allowed.includes(to);
}

export type RunState = z.infer<typeof RunStateSchema>;
export type RunOutcome = z.infer<typeof RunOutcomeSchema>;
export type CreateRunBody = z.infer<typeof CreateRunBodySchema>;
export type Run = z.infer<typeof RunSchema>;
export type RunPreview = z.infer<typeof RunPreviewSchema>;
