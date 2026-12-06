import { apiRequest } from './client.js';

export interface AuditEvent {
  id: string;
  actorId: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string | null;
  targetRefId: string | null;
  runId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditEventsResponse {
  events: AuditEvent[];
  total: number;
  page: number;
  limit: number;
}

export interface ListAuditEventsParams {
  page?: number;
  limit?: number;
  action?: string;
  actorId?: string;
  targetType?: string;
  from?: string;
  to?: string;
}

export async function listAuditEvents(params: ListAuditEventsParams = {}): Promise<AuditEventsResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.action) qs.set('action', params.action);
  if (params.actorId) qs.set('actorId', params.actorId);
  if (params.targetType) qs.set('targetType', params.targetType);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);

  const queryStr = qs.toString();
  const path = queryStr ? `/api/v1/audit-events?${queryStr}` : '/api/v1/audit-events';
  return apiRequest<AuditEventsResponse>(path);
}
