import { apiRequest } from './client.js';

export interface TestProfile {
  id: string;
  name: string;
  profileType: string;
  description: string | null;
  configuration: Record<string, unknown>;
  version: number;
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCustomProfileInput {
  name: string;
  description?: string;
  profileType: string;
  configuration: Record<string, unknown>;
}

export interface UpdateCustomProfileInput {
  name?: string;
  description?: string | null;
  profileType?: string;
  configuration?: Record<string, unknown>;
}

export interface ProfilesListResponse {
  profiles: TestProfile[];
  total?: number;
}

export async function listProfiles(): Promise<TestProfile[]> {
  const res = await apiRequest<ProfilesListResponse | TestProfile[]>('/api/v1/profiles');
  if (Array.isArray(res)) {
    return res;
  }
  return res.profiles || [];
}

export async function getProfile(id: string): Promise<TestProfile> {
  const res = await apiRequest<{ profile: TestProfile } | TestProfile>(`/api/v1/profiles/${id}`);
  if ('profile' in res) {
    return res.profile;
  }
  return res;
}

export async function createProfile(data: CreateCustomProfileInput): Promise<TestProfile> {
  const res = await apiRequest<{ profile: TestProfile } | TestProfile>('/api/v1/profiles', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if ('profile' in res) {
    return res.profile;
  }
  return res;
}

export async function updateProfile(id: string, data: UpdateCustomProfileInput): Promise<TestProfile> {
  const res = await apiRequest<{ profile: TestProfile } | TestProfile>(`/api/v1/profiles/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  if ('profile' in res) {
    return res.profile;
  }
  return res;
}

export async function deleteProfile(id: string): Promise<{ deleted: boolean; id: string }> {
  return apiRequest<{ deleted: boolean; id: string }>(`/api/v1/profiles/${id}`, {
    method: 'DELETE',
  });
}
