import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getCurrentUser, getAuthStatus, login as loginApi, setupAdmin as setupApi, logout as logoutApi } from '../api/auth.js';
import type { LoginBody } from '@loadsentry/shared-schemas';

export function useAuth() {
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ['auth', 'status'],
    queryFn: getAuthStatus,
    staleTime: 60_000,
  });

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: getCurrentUser,
    retry: false,
    staleTime: 300_000,
  });

  const loginMutation = useMutation({
    mutationFn: (credentials: LoginBody) => loginApi(credentials),
    onSuccess: (user) => {
      queryClient.setQueryData(['auth', 'me'], user);
      queryClient.invalidateQueries({ queryKey: ['auth'] });
    },
  });

  const setupMutation = useMutation({
    mutationFn: (data: { email: string; password: string; setupToken?: string }) => setupApi(data),
    onSuccess: (user) => {
      queryClient.setQueryData(['auth', 'me'], user);
      queryClient.invalidateQueries({ queryKey: ['auth'] });
    },
  });

  const logoutMutation = useMutation({
    mutationFn: logoutApi,
    onSuccess: () => {
      queryClient.setQueryData(['auth', 'me'], null);
      queryClient.clear();
    },
  });

  return {
    user: meQuery.data ?? null,
    isLoading: meQuery.isLoading,
    isAuthenticated: !!meQuery.data,
    setupRequired: statusQuery.data?.setupRequired ?? false,
    isStatusLoading: statusQuery.isLoading,
    login: loginMutation.mutateAsync,
    isLoggingIn: loginMutation.isPending,
    loginError: loginMutation.error as Error | null,
    setup: setupMutation.mutateAsync,
    isSettingUp: setupMutation.isPending,
    setupError: setupMutation.error as Error | null,
    logout: logoutMutation.mutateAsync,
    isLoggingOut: logoutMutation.isPending,
    refetchMe: meQuery.refetch,
  };
}
