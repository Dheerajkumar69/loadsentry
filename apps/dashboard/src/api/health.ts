import { apiRequest } from './client.js';

export interface HealthStatus {
  status: 'ok' | 'healthy' | 'degraded' | 'unhealthy' | string;
  timestamp: string;
  version?: string;
  workers?: {
    total: number;
    active: number;
    healthy: boolean;
  };
  services?: {
    database?: string;
    redis?: string;
  };
}

export async function getHealth(): Promise<HealthStatus> {
  return apiRequest<HealthStatus>('/api/v1/health');
}

export async function getReadiness(): Promise<{ status: string; services?: Record<string, string> }> {
  return apiRequest<{ status: string; services?: Record<string, string> }>('/api/v1/ready');
}
