import { apiRequest } from './client.js';

export interface EmergencyStopStatus {
  active: boolean;
  reason?: string;
  activatedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ServerLimits {
  maxRequestsPerSecond: number;
  maxDurationSeconds: number;
  maxVirtualUsers: number;
  maxTotalRequests: number;
  maxConcurrentTests: number;
}

export async function getEmergencyStop(): Promise<EmergencyStopStatus> {
  return apiRequest<EmergencyStopStatus>('/api/v1/settings/emergency-stop');
}

export async function setEmergencyStop(active: boolean, reason?: string): Promise<EmergencyStopStatus> {
  return apiRequest<EmergencyStopStatus>('/api/v1/settings/emergency-stop', {
    method: 'POST',
    body: JSON.stringify({ active, reason }),
  });
}

export async function getServerLimits(): Promise<ServerLimits> {
  return apiRequest<ServerLimits>('/api/v1/settings/limits');
}
