import { z } from 'zod';

export const EnvironmentSchema = z.enum(['development', 'staging', 'production']);

export const CreateTargetBodySchema = z.object({
  name: z.string().min(1).max(100),
  baseUrl: z.string().url(),
  environment: EnvironmentSchema,
  notes: z.string().max(2000).optional(),
  authorizedPaths: z.array(z.string().startsWith('/')).default(['/']),
});

export const UpdateTargetBodySchema = CreateTargetBodySchema.partial();

export const TargetSchema = z.object({
  id: z.string(),
  userId: z.string().optional(),
  name: z.string(),
  baseUrl: z.string(),
  hostname: z.string().optional(),
  port: z.number().int().optional(),
  scheme: z.string().optional(),
  normalizedHostname: z.string().optional(),
  environment: EnvironmentSchema,
  verificationStatus: z.enum(['unverified', 'pending', 'verified', 'expired', 'failed']),
  verifiedAt: z.string().datetime().nullable().optional(),
  verificationExpiresAt: z.string().datetime().nullable().optional(),
  authorizedPaths: z.array(z.string()).optional(),
  notes: z.string().nullable().optional(),
  lastTestedAt: z.string().datetime().nullable().optional(),
  lastTestRun: z.any().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const VerificationMethodSchema = z.enum(['dns-txt', 'http-file']);

export const CreateVerificationBodySchema = z.object({
  method: VerificationMethodSchema,
});

export const VerificationSchema = z.object({
  id: z.string(),
  targetId: z.string(),
  method: VerificationMethodSchema,
  // Only show DNS record name or HTTP path, NOT the raw token (security)
  dnsRecordName: z.string().optional(),
  dnsRecordValue: z.string().optional(),
  httpPath: z.string().optional(),
  status: z.enum(['pending', 'verified', 'failed', 'expired']),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  attempts: z.number().int(),
});

export type Environment = z.infer<typeof EnvironmentSchema>;
export type CreateTargetBody = z.infer<typeof CreateTargetBodySchema>;
export type UpdateTargetBody = z.infer<typeof UpdateTargetBodySchema>;
export type Target = z.infer<typeof TargetSchema>;
export type VerificationMethod = z.infer<typeof VerificationMethodSchema>;
export type Verification = z.infer<typeof VerificationSchema>;
