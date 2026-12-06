import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';
import {
  OctagonAlert,
  Zap,
  ArrowRight,
  Activity,
  ExternalLink,
} from 'lucide-react';
import { listTargets } from '../api/targets.js';
import { listRuns } from '../api/runs.js';
import { getHealth } from '../api/health.js';
import { listWorkers, isWorkerOnline } from '../api/workers.js';
import { getEmergencyStop, setEmergencyStop } from '../api/settings.js';
import { Card, CardHeader, CardTitle, CardBody, MetricCard } from '../components/Card.js';
import { RunStateBadge, OutcomeBadge, EnvironmentBadge, StatusBadge } from '../components/Badge.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { EmptyState } from '../components/EmptyState.js';
import { Modal } from '../components/Modal.js';
import { NumberTicker } from '@/components/ui/number-ticker';
import { FADE_SLIDE_VARIANTS } from '../lib/motion.js';
import { cn } from '../lib/utils.js';

export function OverviewPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');

  const targetsQuery = useQuery({
    queryKey: ['targets'],
    queryFn: listTargets,
  });

  const runsQuery = useQuery({
    queryKey: ['runs', 'recent'],
    queryFn: () => listRuns({ limit: 10 }),
    refetchInterval: 5000,
  });

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: getHealth,
    refetchInterval: 10000,
  });

  const workersQuery = useQuery({
    queryKey: ['workers'],
    queryFn: listWorkers,
    refetchInterval: 5000,
  });

  const emergencyStopQuery = useQuery({
    queryKey: ['settings', 'emergency-stop'],
    queryFn: getEmergencyStop,
    refetchInterval: 5000,
  });

  const emergencyStopMutation = useMutation({
    mutationFn: ({ active, reason }: { active: boolean; reason?: string }) =>
      setEmergencyStop(
        active,
        reason || (active ? 'Emergency stop triggered from overview' : 'Deactivated from overview')
      ),
    onSuccess: () => {
      setShowEmergencyModal(false);
      setEmergencyReason('');
      queryClient.invalidateQueries({ queryKey: ['settings', 'emergency-stop'] });
      queryClient.invalidateQueries({ queryKey: ['runs'] });
    },
  });

  const targets = targetsQuery.data ?? [];
  const runs = runsQuery.data?.runs ?? [];
  const activeRuns = runs.filter((r) => ['queued', 'starting', 'running', 'stopping'].includes(r.state));
  const completedRuns = runs.filter((r) => ['completed', 'failed', 'aborted', 'interrupted'].includes(r.state));
  const mostRecentRun = runs[0] ?? null;

  const isEmergencyActive = emergencyStopQuery.data?.active ?? false;
  const apiHealthy = healthQuery.data?.status === 'ok' || healthQuery.data?.status === 'healthy';
  const workersList = workersQuery.data ?? [];
  const onlineWorkers = workersList.filter((w) => isWorkerOnline(w));
  const busyWorkers = onlineWorkers.filter((w) => w.status === 'busy' || Boolean(w.currentRunId));
  const hasOnlineWorker = onlineWorkers.length > 0;
  const fleetHealthy = apiHealthy && hasOnlineWorker;

  const handleToggleEmergency = () => {
    setEmergencyReason('');
    setShowEmergencyModal(true);
  };

  const isLoading = targetsQuery.isLoading || runsQuery.isLoading;

  if (isLoading && targets.length === 0) {
    return <Spinner center size="lg" label="Loading overview metrics..." />;
  }

  return (
    <motion.div variants={FADE_SLIDE_VARIANTS} initial="hidden" animate="visible">
      <div className="page-header">
        <div>
          <h1 className="page-title">System Overview</h1>
          <p className="page-subtitle">Real-time fleet health, active runs, and load testing telemetry</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className={cn(
              'btn',
              isEmergencyActive ? 'btn-danger font-semibold ring-2 ring-red-500/30' : 'btn-outline'
            )}
            onClick={handleToggleEmergency}
            disabled={emergencyStopMutation.isPending}
          >
            <OctagonAlert className="h-4 w-4" aria-hidden="true" />
            <span>
              {emergencyStopMutation.isPending
                ? 'Updating...'
                : isEmergencyActive
                  ? 'Emergency Stop Active'
                  : 'Emergency Stop'}
            </span>
          </button>

          <Link to="/tests/new" className="btn btn-primary">
            <Zap className="h-4 w-4" aria-hidden="true" />
            <span>Launch New Test</span>
          </Link>
        </div>
      </div>

      <div className="page-body">
        {isEmergencyActive && (
          <Alert
            variant="danger"
            title="CRITICAL: Emergency Stop Active"
            action={
              <button
                type="button"
                className="btn btn-sm btn-outline border-red-300 bg-white text-red-700 hover:bg-red-50"
                onClick={() => emergencyStopMutation.mutate({ active: false })}
                disabled={emergencyStopMutation.isPending}
              >
                Deactivate Stop
              </button>
            }
          >
            All load testing execution is halted system-wide. Reason: &ldquo;
            {emergencyStopQuery.data?.reason || 'Activated by operator'}&rdquo;.
          </Alert>
        )}

        {!workersQuery.isLoading && !hasOnlineWorker && (
          <Alert
            variant="warning"
            title="No Online Workers Detected"
            action={
              <Link to="/settings" className="btn btn-sm btn-outline bg-white">
                View Fleet Status
              </Link>
            }
          >
            Zero load-testing workers are currently heartbeating. Newly launched tests will remain{' '}
            <code>queued</code> until a worker container comes online.
          </Alert>
        )}

        <div className="grid grid-4">
          <MetricCard
            label="Registered Targets"
            value={targets.length > 0 ? <NumberTicker value={targets.length} /> : 0}
            sub={`${targets.filter((t) => t.verificationStatus === 'verified').length} verified for testing`}
          />

          <MetricCard
            label="Active Tests"
            value={activeRuns.length > 0 ? <NumberTicker value={activeRuns.length} /> : 0}
            variant={activeRuns.length > 0 ? 'warning' : 'default'}
            sub={
              activeRuns.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-blue-600">
                  <span className="pulse-dot h-2 w-2" aria-hidden="true" />
                  In progress
                </span>
              ) : (
                'Idle (no load running)'
              )
            }
          />

          <MetricCard
            label="Total Tests Executed"
            value={
              (runsQuery.data?.total ?? completedRuns.length) > 0 ? (
                <NumberTicker value={runsQuery.data?.total ?? completedRuns.length} />
              ) : (
                0
              )
            }
            sub="Lifetime test runs"
          />

          <MetricCard
            label="Worker Fleet Health"
            value={
              <span className="inline-flex items-center gap-2">
                <span
                  className={cn(
                    'h-2.5 w-2.5 rounded-full',
                    fleetHealthy ? 'bg-emerald-500' : hasOnlineWorker ? 'bg-amber-500' : 'bg-red-500'
                  )}
                  aria-hidden="true"
                />
                <span>
                  {workersQuery.isLoading
                    ? 'CHECKING'
                    : fleetHealthy
                      ? 'ONLINE'
                      : hasOnlineWorker
                        ? 'DEGRADED'
                        : 'OFFLINE'}
                </span>
              </span>
            }
            variant={fleetHealthy ? 'success' : 'warning'}
            sub={
              workersQuery.isLoading
                ? 'Querying worker fleet...'
                : `${onlineWorkers.length} online (${busyWorkers.length} busy) · ${workersList.length} registered`
            }
          />
        </div>

        {targets.length === 0 ? (
          <EmptyState
            title="No Targets Configured"
            description="Register a website, staging environment, or API host to begin authorized load testing with safe ceilings."
            action={
              <Link to="/targets" className="btn btn-primary btn-lg">
                Add Your First Target
              </Link>
            }
          />
        ) : (
          <>
            {mostRecentRun && (
              <Card className="border-l-4 border-l-blue-600">
                <CardHeader>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Most Recent Execution
                    </div>
                    <CardTitle className="mt-0.5 flex items-center gap-2">
                      <span>{mostRecentRun.targetName || 'Test Run'}</span>
                      <code className="text-xs font-medium text-slate-600">
                        {mostRecentRun.id.slice(0, 8)}
                      </code>
                    </CardTitle>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <RunStateBadge state={mostRecentRun.state} />
                    <OutcomeBadge outcome={mostRecentRun.outcome} />
                    <Link
                      to={
                        ['running', 'starting', 'stopping'].includes(mostRecentRun.state)
                          ? '/runs/$id'
                          : '/runs/$id/report'
                      }
                      params={{ id: mostRecentRun.id }}
                      className="btn btn-sm btn-outline"
                    >
                      {['running', 'starting', 'stopping'].includes(mostRecentRun.state) ? (
                        <>
                          <Activity className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                          <span>Watch Live</span>
                        </>
                      ) : (
                        <>
                          <span>View Report</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </>
                      )}
                    </Link>
                  </div>
                </CardHeader>
                <CardBody>
                  <div className="grid grid-4">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Environment
                      </div>
                      <div className="mt-1">
                        <EnvironmentBadge env={mostRecentRun.environment} />
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Started At
                      </div>
                      <div className="mt-1 text-sm text-slate-700 tabular-nums">
                        {mostRecentRun.startedAt
                          ? new Date(mostRecentRun.startedAt).toLocaleString()
                          : 'Pending'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        P95 Latency
                      </div>
                      <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
                        {(mostRecentRun as any)?.summary?.latencies?.p95Ms
                          ? `${Math.round((mostRecentRun as any).summary.latencies.p95Ms)} ms`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Outcome / Status
                      </div>
                      <div className="mt-1 text-sm font-medium text-slate-800">
                        {mostRecentRun.stopReason ? (
                          <span className="text-red-600">Stopped: {mostRecentRun.stopReason}</span>
                        ) : mostRecentRun.outcome ? (
                          mostRecentRun.outcome.toUpperCase()
                        ) : (
                          mostRecentRun.state
                        )}
                      </div>
                    </div>
                  </div>
                </CardBody>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Recent Test Runs</CardTitle>
                <Link to="/runs" className="btn btn-sm btn-outline">
                  <span>View All History</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </CardHeader>
              {runs.length === 0 ? (
                <CardBody>
                  <p className="py-6 text-center text-sm text-slate-500">
                    No test runs have been executed yet.
                  </p>
                </CardBody>
              ) : (
                <div className="table-container">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Date &amp; Time</th>
                        <th>Target</th>
                        <th>Environment</th>
                        <th>State</th>
                        <th>Outcome</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.slice(0, 5).map((run) => (
                        <tr key={run.id}>
                          <td className="tabular-nums text-slate-600">
                            {run.startedAt
                              ? new Date(run.startedAt).toLocaleString()
                              : new Date(run.createdAt).toLocaleString()}
                          </td>
                          <td className="font-semibold text-slate-900">{run.targetName}</td>
                          <td>
                            <EnvironmentBadge env={run.environment} />
                          </td>
                          <td>
                            <RunStateBadge state={run.state} />
                          </td>
                          <td>
                            <OutcomeBadge outcome={run.outcome} />
                          </td>
                          <td className="text-right">
                            {['running', 'starting', 'stopping'].includes(run.state) ? (
                              <Link
                                to="/runs/$id"
                                params={{ id: run.id }}
                                className="btn btn-sm btn-primary"
                              >
                                Live Stream
                              </Link>
                            ) : (
                              <Link
                                to="/runs/$id/report"
                                params={{ id: run.id }}
                                className="btn btn-sm btn-outline"
                              >
                                Report
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Configured Targets</CardTitle>
                <Link to="/targets" className="btn btn-sm btn-outline">
                  <span>Manage Targets</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </CardHeader>
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Target Name</th>
                      <th>Base URL</th>
                      <th>Environment</th>
                      <th>Verification Status</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targets.slice(0, 4).map((target) => (
                      <tr key={target.id}>
                        <td className="font-semibold text-slate-900">{target.name}</td>
                        <td>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">
                            {target.baseUrl}
                          </code>
                        </td>
                        <td>
                          <EnvironmentBadge env={target.environment} />
                        </td>
                        <td>
                          <StatusBadge status={target.verificationStatus} />
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link
                              to="/targets/$id"
                              params={{ id: target.id }}
                              className="btn btn-sm btn-outline"
                            >
                              View
                            </Link>
                            {target.verificationStatus === 'verified' && (
                              <Link
                                to="/tests/new"
                                search={{ targetId: target.id }}
                                className="btn btn-sm btn-primary"
                              >
                                Test
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>

      <Modal
        isOpen={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        title={isEmergencyActive ? 'Deactivate Emergency Stop' : 'Confirm Emergency Stop Activation'}
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setShowEmergencyModal(false)}
              disabled={emergencyStopMutation.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className={cn('btn', isEmergencyActive ? 'btn-success' : 'btn-danger')}
              onClick={() => {
                const reason = emergencyReason.trim();
                emergencyStopMutation.mutate({
                  active: !isEmergencyActive,
                  ...(reason ? { reason } : {}),
                });
              }}
              disabled={emergencyStopMutation.isPending}
            >
              {emergencyStopMutation.isPending
                ? 'Updating...'
                : isEmergencyActive
                  ? 'Deactivate Emergency Stop'
                  : 'Activate Emergency Stop'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {isEmergencyActive ? (
            <p className="text-sm text-slate-700">
              Deactivate the global emergency stop and resume normal load testing operations?
            </p>
          ) : (
            <Alert variant="danger">
              Activating emergency stop will immediately terminate all active tests system-wide and
              prevent new tests from starting.
            </Alert>
          )}
          {!isEmergencyActive && (
            <div>
              <label htmlFor="overview-emergency-reason" className="form-label">
                Reason (optional)
              </label>
              <input
                id="overview-emergency-reason"
                type="text"
                className="form-input"
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="e.g. Target latency spike observed"
              />
            </div>
          )}
        </div>
      </Modal>
    </motion.div>
  );
}
