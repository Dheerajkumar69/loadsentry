import { apiRequest } from './client.js';

export interface WebhookRecord {
  id: string;
  name: string;
  provider: 'json' | 'slack' | 'discord';
  url: string;
  hasSecret: boolean;
  events: string[];
  enabled: boolean;
  lastDeliveredAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  role: 'viewer' | 'operator' | 'admin';
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  email: string;
  role: 'admin' | 'operator' | 'viewer';
  createdAt: string;
  disabledAt: string | null;
}

export async function listWebhooks(): Promise<WebhookRecord[]> {
  const res = await apiRequest<{ webhooks: WebhookRecord[] }>('/api/v1/webhooks');
  return res.webhooks ?? [];
}

export async function createWebhook(data: {
  name: string;
  provider: 'json' | 'slack' | 'discord';
  url: string;
  secret?: string;
  events?: string[];
}): Promise<WebhookRecord> {
  const res = await apiRequest<{ webhook: WebhookRecord }>('/api/v1/webhooks', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return res.webhook;
}

export async function deleteWebhook(id: string): Promise<void> {
  await apiRequest(`/api/v1/webhooks/${id}`, { method: 'DELETE' });
}

export async function testWebhook(id: string): Promise<{ statusCode: number | null; error: string | null }> {
  return apiRequest(`/api/v1/webhooks/${id}/test`, { method: 'POST' });
}

export async function listApiKeys(): Promise<ApiKeyRecord[]> {
  const res = await apiRequest<{ apiKeys: ApiKeyRecord[] }>('/api/v1/api-keys');
  return res.apiKeys ?? [];
}

export async function createApiKey(data: {
  name: string;
  role: 'viewer' | 'operator' | 'admin';
  expiresInDays?: number;
}): Promise<{ apiKey: ApiKeyRecord; token: string }> {
  return apiRequest('/api/v1/api-keys', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiRequest(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
}

export async function listUsers(): Promise<UserRecord[]> {
  const res = await apiRequest<{ users: UserRecord[] }>('/api/v1/users');
  return res.users ?? [];
}

export async function createUser(data: {
  email: string;
  password: string;
  role: 'admin' | 'operator' | 'viewer';
}): Promise<UserRecord> {
  const res = await apiRequest<{ user: UserRecord }>('/api/v1/users', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return res.user;
}

export async function updateUser(
  id: string,
  data: { role?: 'admin' | 'operator' | 'viewer'; disabled?: boolean }
): Promise<UserRecord> {
  const res = await apiRequest<{ user: UserRecord }>(`/api/v1/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  return res.user;
}
