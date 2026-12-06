import { z } from 'zod';

export const MetricBucketSchema = z.object({
  runId: z.string(),
  bucketTimestamp: z.string().datetime(),
  virtualUsers: z.number().nullable(),
  requestsPerSecond: z.number().nullable(),
  p50LatencyMs: z.number().nullable(),
  p90LatencyMs: z.number().nullable(),
  p95LatencyMs: z.number().nullable(),
  p99LatencyMs: z.number().nullable(),
  minLatencyMs: z.number().nullable(),
  maxLatencyMs: z.number().nullable(),
  errorRatePct: z.number().nullable(),
  totalRequests: z.number().int(),
  successfulRequests: z.number().int(),
  failedRequests: z.number().int(),
  bytesReceived: z.number(),
  bytesSent: z.number(),
  timeouts: z.number().int(),
  statusCodes: z.record(z.number()).nullable(),
  workerCpuPct: z.number().nullable(),
  workerMemoryMb: z.number().nullable(),
});

export type MetricBucket = z.infer<typeof MetricBucketSchema>;
