import { apiRequest } from './client.js';

export interface WorkerInfo {
  id: string;
  name: string;
  status: string;
  version: string | null;
  capabilities: string[] | null;
  maxConcurrentRuns: number;
  maxVirtualUsers: number;
  currentRunId: string | null;
  lastHeartbeatAt: string | null;
  registeredAt: string;
  updatedAt: string;
}

export interface WorkersResponse {
  workers: WorkerInfo[];
}

export const WORKER_HEARTBEAT_STALE_MS = 30_000;

export function isWorkerOnline(worker: WorkerInfo, nowMs = Date.now()): boolean {
  if (worker.status === 'offline' || worker.status === 'error') {
    return false;
  }
  if (!worker.lastHeartbeatAt) {
    return false;
  }
  const lastHb = new Date(worker.lastHeartbeatAt).getTime();
  if (Number.isNaN(lastHb)) {
    return false;
  }
  return nowMs - lastHb <= WORKER_HEARTBEAT_STALE_MS;
}

export async function listWorkers(): Promise<WorkerInfo[]> {
  const res = await apiRequest<WorkersResponse>('/api/v1/workers');
  return res.workers ?? [];
}
