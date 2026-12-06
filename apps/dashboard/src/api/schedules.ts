import { apiRequest } from './client.js';

export interface Schedule {
  id: string;
  name: string;
  targetId: string;
  targetName: string;
  profileId: string;
  profileName: string;
  cronExpression: string;
  config: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunId: string | null;
  previousRunId: string | null;
  lastTriggeredAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listSchedules(): Promise<Schedule[]> {
  const res = await apiRequest<{ schedules: Schedule[] }>('/api/v1/schedules');
  return res.schedules ?? [];
}

export async function createSchedule(data: {
  name: string;
  targetId: string;
  profileId: string;
  cronExpression: string;
  enabled?: boolean;
  config?: Record<string, unknown>;
}): Promise<Schedule> {
  const res = await apiRequest<{ schedule: Schedule }>('/api/v1/schedules', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return res.schedule;
}

export async function updateSchedule(
  id: string,
  data: { name?: string; cronExpression?: string; enabled?: boolean }
): Promise<Schedule> {
  const res = await apiRequest<{ schedule: Schedule }>(`/api/v1/schedules/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  return res.schedule;
}

export async function deleteSchedule(id: string): Promise<void> {
  await apiRequest(`/api/v1/schedules/${id}`, { method: 'DELETE' });
}

export async function triggerSchedule(id: string): Promise<{ runId: string }> {
  return apiRequest<{ runId: string }>(`/api/v1/schedules/${id}/trigger`, {
    method: 'POST',
  });
}
