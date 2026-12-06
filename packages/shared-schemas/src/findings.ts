import { z } from 'zod';

export const FindingSeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export const FindingCategorySchema = z.enum([
  'application-bottleneck',
  'database-pressure',
  'resource-exhaustion',
  'cdn-caching',
  'external-dependency',
  'rate-limiting',
  'worker-saturation',
  'recovery',
]);
export const FindingConfidenceSchema = z.enum(['confirmed', 'likely', 'possible']);

export const FindingSchema = z.object({
  id: z.string(),
  runId: z.string(),
  severity: FindingSeveritySchema,
  category: FindingCategorySchema,
  confidence: FindingConfidenceSchema,
  title: z.string(),
  evidence: z.string(),
  recommendation: z.string(),
  affectedEndpoint: z.string().nullable(),
  affectedStage: z.string().nullable(),
  status: z.enum(['open', 'acknowledged', 'resolved']),
  createdAt: z.string().datetime(),
});

export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;
export type FindingCategory = z.infer<typeof FindingCategorySchema>;
export type FindingConfidence = z.infer<typeof FindingConfidenceSchema>;
export type Finding = z.infer<typeof FindingSchema>;
