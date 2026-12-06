import { z } from 'zod';

export const WorkerStatusSchema = z.enum(['idle', 'busy', 'offline', 'error']);

export const WorkerSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: WorkerStatusSchema,
  version: z.string(),
  capabilities: z.array(z.string()),
  currentRunId: z.string().nullable(),
  lastHeartbeatAt: z.string().datetime().nullable(),
  resourceLimits: z.object({
    maxConcurrentRuns: z.number().int(),
    maxVirtualUsers: z.number().int(),
    maxMemoryMb: z.number().int(),
  }),
  registeredAt: z.string().datetime(),
});

export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;
export type Worker = z.infer<typeof WorkerSchema>;
