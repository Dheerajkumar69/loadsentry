import { apiRequest } from './client.js';
import type { Profile, CreateProfileBody } from '@loadsentry/shared-schemas';

export interface ProfilesListResponse {
  profiles: Profile[];
  total?: number;
}

export async function listProfiles(): Promise<Profile[]> {
  const res = await apiRequest<ProfilesListResponse | Profile[]>('/api/v1/profiles');
  if (Array.isArray(res)) {
    return res;
  }
  return res.profiles || [];
}

export async function getProfile(id: string): Promise<Profile> {
  const res = await apiRequest<{ profile: Profile } | Profile>(`/api/v1/profiles/${id}`);
  if ('profile' in res) {
    return res.profile;
  }
  return res;
}

export async function createProfile(data: CreateProfileBody): Promise<Profile> {
  const res = await apiRequest<{ profile: Profile } | Profile>('/api/v1/profiles', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if ('profile' in res) {
    return res.profile;
  }
  return res;
}
