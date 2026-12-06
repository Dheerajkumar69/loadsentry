import { apiRequest } from './client.js';
import type { User, LoginBody } from '@loadsentry/shared-schemas';

export interface AuthStatusResponse {
  setupRequired: boolean;
}

export interface UserResponse {
  user: User;
}

export async function getAuthStatus(): Promise<AuthStatusResponse> {
  return apiRequest<AuthStatusResponse>('/api/v1/auth/status');
}

export async function getCurrentUser(): Promise<User> {
  const res = await apiRequest<UserResponse | User>('/api/v1/auth/me');
  if ('user' in res) {
    return res.user;
  }
  return res as User;
}

export async function login(credentials: LoginBody): Promise<User> {
  const res = await apiRequest<UserResponse | User>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
  if ('user' in res) {
    return res.user;
  }
  return res as User;
}

export async function setupAdmin(data: { email: string; password: string; setupToken?: string }): Promise<User> {
  const res = await apiRequest<UserResponse | User>('/api/v1/auth/setup', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if ('user' in res) {
    return res.user;
  }
  return res as User;
}

export async function logout(): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>('/api/v1/auth/logout', {
    method: 'POST',
  });
}
