import { apiRequest } from './client.js';

export interface WorkerInfo {
  id: string;
  status: string;
  currentRunId: string | null;
  lastHeartbeatAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkersResponse {
  workers: WorkerInfo[];
}

export async function listWorkers(): Promise<WorkerInfo[]> {
  const res = await apiRequest<WorkersResponse>('/api/v1/workers');
  return res.workers ?? [];
}
