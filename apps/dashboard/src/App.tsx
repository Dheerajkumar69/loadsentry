import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Navigate,
  Outlet,
} from '@tanstack/react-router';
import { Layout } from './components/Layout.js';
import { LoginPage } from './pages/LoginPage.js';
import { OverviewPage } from './pages/OverviewPage.js';
import { TargetsPage } from './pages/TargetsPage.js';
import { TargetDetailPage } from './pages/TargetDetailPage.js';
import { NewTestPage } from './pages/NewTestPage.js';
import { RunsHistoryPage } from './pages/RunsHistoryPage.js';
import { RunLivePage } from './pages/RunLivePage.js';
import { RunReportPage } from './pages/RunReportPage.js';
import { RunComparePage } from './pages/RunComparePage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { AuditLogPage } from './pages/AuditLogPage.js';
import { SchedulesPage } from './pages/SchedulesPage.js';
import { useAuth } from './hooks/useAuth.js';
import { Spinner } from './components/Spinner.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function ProtectedLayout(): React.ReactElement {
  const { isAuthenticated, isLoading, setupRequired } = useAuth();

  if (isLoading) {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          height: '100vh',
          background: 'var(--bg-main)',
        }}
      >
        <Spinner size="lg" />
      </div>
    );
  }

  if (setupRequired || !isAuthenticated) {
    return <Navigate to="/login" />;
  }

  return <Layout />;
}

function PublicLogin(): React.ReactElement {
  const { isAuthenticated, isLoading, setupRequired } = useAuth();

  if (!isLoading && isAuthenticated && !setupRequired) {
    return <Navigate to="/overview" />;
  }

  return <LoginPage />;
}

// 1. Root route
const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

// 2. Public Login / Setup route
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: PublicLogin,
});

// 3. Authenticated Shell
const authShellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'auth',
  component: ProtectedLayout,
});

// 4. Authenticated Child Routes
const indexRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/',
  component: () => <Navigate to="/overview" />,
});

const overviewRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/overview',
  component: OverviewPage,
});

const targetsRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/targets',
  component: TargetsPage,
});

const targetDetailRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/targets/$id',
  component: TargetDetailPage,
});

const newTestRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/tests/new',
  component: NewTestPage,
});

const runsRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/runs',
  component: RunsHistoryPage,
});

const runLiveRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/runs/$id',
  component: RunLivePage,
});

const runReportRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/runs/$id/report',
  component: RunReportPage,
});

const runCompareRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/runs/$id/compare',
  component: RunComparePage,
});

const settingsRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/settings',
  component: SettingsPage,
});

const auditRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/audit',
  component: AuditLogPage,
});

const schedulesRoute = createRoute({
  getParentRoute: () => authShellRoute,
  path: '/schedules',
  component: SchedulesPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  authShellRoute.addChildren([
    indexRoute,
    overviewRoute,
    targetsRoute,
    targetDetailRoute,
    newTestRoute,
    runsRoute,
    runLiveRoute,
    runReportRoute,
    runCompareRoute,
    settingsRoute,
    auditRoute,
    schedulesRoute,
  ]),
]);

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export default function App(): React.ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
