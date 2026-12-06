const BASE_URL = (import.meta as unknown as { env: { VITE_API_URL?: string } }).env.VITE_API_URL || '';

export interface ApiError {
  error?: {
    code?: string;
    message?: string;
    requestId?: string;
  };
}

export async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: { message: res.statusText } })) as ApiError;
    throw new Error(err.error?.message || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export { BASE_URL };
