import { apiRequest } from './client.js';
import type {
  Run,
  RunPreview,
  CreateRunBody,
  MetricBucket,
} from '@loadsentry/shared-schemas';

export interface RunsListResponse {
  runs: Run[];
  total?: number;
}

export interface RunSummaryMetrics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  timeouts: number;
  bytesReceived: number;
  bytesSent: number;
  p50LatencyMs: number | null;
  p90LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  errorRatePct: number | null;
  requestsPerSecond: number | null;
  statusCodes?: Record<string, number>;
}

export interface ThresholdResult {
  metric: string;
  target: string;
  actual: number | string;
  passed: boolean;
}

export interface RunReport {
  run: Run;
  summary: RunSummaryMetrics;
  thresholdResults?: ThresholdResult[];
  statusCodes?: Record<string, number>;
  effectiveConfig?: Record<string, unknown>;
  buckets?: MetricBucket[];
  warnings?: string[];
  findings?: Array<{
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    category: string;
    title: string;
    description?: string;
  }>;
}

export interface RunPreviewResponse extends RunPreview {
  canStart?: boolean;
}

export async function listRuns(params?: {
  targetId?: string;
  state?: string;
  page?: number;
  limit?: number;
}): Promise<RunsListResponse> {
  const query = new URLSearchParams();
  if (params?.targetId) query.set('targetId', params.targetId);
  if (params?.state) query.set('state', params.state);
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));

  const qs = query.toString();
  const url = qs ? `/api/v1/runs?${qs}` : '/api/v1/runs';
  const res = await apiRequest<RunsListResponse | Run[]>(url);
  if (Array.isArray(res)) {
    return { runs: res, total: res.length };
  }
  return res;
}

export async function getRun(id: string): Promise<Run> {
  const res = await apiRequest<{ run: Run } | Run>(`/api/v1/runs/${id}`);
  if ('run' in res) {
    return res.run;
  }
  return res;
}

export async function getRunMetrics(id: string): Promise<MetricBucket[]> {
  const res = await apiRequest<{ metrics: MetricBucket[] } | MetricBucket[]>(`/api/v1/runs/${id}/metrics`);
  if (Array.isArray(res)) {
    return res;
  }
  return res.metrics || [];
}

export async function previewRun(data: {
  targetId: string;
  profileId?: string;
  path?: string;
  ratePerSecond?: number;
  durationSeconds?: number;
  maxVUs?: number;
  expectedStatus?: number;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  endpoints?: Array<{
    path: string;
    method?: string;
    weight?: number;
    headers?: Record<string, string>;
    body?: string;
  }>;
  confirmProductionRisk?: boolean;
  config?: Record<string, unknown>;
}): Promise<RunPreviewResponse> {
  // Merge nested config into the top level for API compatibility
  const { config: nestedConfig, ...rest } = data;
  const payload = { ...rest, ...(nestedConfig ?? {}) };
  return apiRequest<RunPreviewResponse>('/api/v1/runs/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createRun(data: Omit<CreateRunBody, 'endpoints'> & {
  path?: string;
  ratePerSecond?: number;
  rps?: number;
  durationSeconds?: number;
  maxVUs?: number;
  expectedStatus?: number | number[];
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  endpoints?: Array<{
    path: string;
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
    weight: number;
    expectedStatus?: number[];
    headers?: Record<string, string>;
    body?: string;
  }>;
  thresholds?: Array<{ metric: string; operator: string; value: number }>;
}): Promise<Run> {
  // Normalize: use ratePerSecond, flatten expectedStatus array → int
  const { rps, expectedStatus, ...rest } = data;
  const payload = {
    ...rest,
    ratePerSecond: rest.ratePerSecond ?? rps,
    expectedStatus: Array.isArray(expectedStatus) ? expectedStatus[0] : expectedStatus,
  };
  const res = await apiRequest<{ run: Run } | Run>('/api/v1/runs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if ('run' in res) {
    return res.run;
  }
  return res;
}

export async function stopRun(id: string, reason = 'Stopped by user from dashboard'): Promise<Run> {
  const res = await apiRequest<{ run: Run } | Run>(`/api/v1/runs/${id}/stop`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  if ('run' in res) {
    return res.run;
  }
  return res;
}

export async function getRunReport(id: string): Promise<RunReport> {
  return apiRequest<RunReport>(`/api/v1/runs/${id}/report`);
}
