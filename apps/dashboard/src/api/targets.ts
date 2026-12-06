import { apiRequest } from './client.js';
import type { Target, CreateTargetBody, UpdateTargetBody, Verification } from '@loadsentry/shared-schemas';

export interface TargetWithVerifications extends Target {
  verifications?: Verification[];
  latestVerification?: Verification;
}

export interface TargetsListResponse {
  targets: Target[];
  total?: number;
}

export async function listTargets(): Promise<Target[]> {
  const res = await apiRequest<TargetsListResponse | Target[]>('/api/v1/targets');
  if (Array.isArray(res)) {
    return res;
  }
  return res.targets || [];
}

export async function getTarget(id: string): Promise<TargetWithVerifications> {
  const res = await apiRequest<{ target: TargetWithVerifications } | TargetWithVerifications>(`/api/v1/targets/${id}`);
  if ('target' in res) {
    return res.target;
  }
  return res;
}

export async function createTarget(data: CreateTargetBody): Promise<Target> {
  const res = await apiRequest<{ target: Target } | Target>('/api/v1/targets', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if ('target' in res) {
    return res.target;
  }
  return res;
}

export async function updateTarget(id: string, data: UpdateTargetBody): Promise<Target> {
  const res = await apiRequest<{ target: Target } | Target>(`/api/v1/targets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  if ('target' in res) {
    return res.target;
  }
  return res;
}

export async function deleteTarget(id: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(`/api/v1/targets/${id}`, {
    method: 'DELETE',
  });
}

export async function startVerification(targetId: string, method: 'dns-txt' | 'http-file' = 'dns-txt'): Promise<Verification> {
  const res = await apiRequest<{ verification: Verification } | Verification>(`/api/v1/targets/${targetId}/verification`, {
    method: 'POST',
    body: JSON.stringify({ method }),
  });
  if ('verification' in res) {
    return res.verification;
  }
  return res;
}

export async function checkVerification(targetId: string): Promise<{ status: string; verified: boolean; message?: string }> {
  return apiRequest<{ status: string; verified: boolean; message?: string }>(`/api/v1/targets/${targetId}/verification/check`, {
    method: 'POST',
  });
}
