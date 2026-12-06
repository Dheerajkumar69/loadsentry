import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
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
    <div>
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">System Overview</h1>
          <p className="page-subtitle">Real-time status and load testing telemetry</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className={`btn ${isEmergencyActive ? 'btn-danger' : 'btn-outline'}`}
            style={isEmergencyActive ? { fontWeight: 700, boxShadow: '0 0 10px rgba(220, 38, 38, 0.4)' } : {}}
            onClick={handleToggleEmergency}
            disabled={emergencyStopMutation.isPending}
          >
            <span>🚨</span>
            <span>
              {emergencyStopMutation.isPending
                ? 'Updating...'
                : isEmergencyActive
                ? 'EMERGENCY STOP ACTIVE (Click to Reset)'
                : 'Emergency Stop'}
            </span>
          </button>

          <Link to="/tests/new" className="btn btn-primary">
            <span>⚡</span>
            <span>Launch New Test</span>
          </Link>
        </div>
      </div>

      <div className="page-body">
        {/* Emergency Stop Active Banner */}
        {isEmergencyActive && (
          <Alert
            variant="danger"
            title="CRITICAL: Emergency Stop Active"
            action={
              <button
                type="button"
                className="btn btn-sm btn-outline"
                style={{ background: '#ffffff', color: 'var(--danger)', borderColor: 'var(--danger)' }}
                onClick={() => emergencyStopMutation.mutate({ active: false })}
                disabled={emergencyStopMutation.isPending}
              >
                Deactivate Stop
              </button>
            }
          >
            All load testing execution is halted system-wide. Reason: &quot;{emergencyStopQuery.data?.reason || 'Activated by operator'}&quot;.
          </Alert>
        )}

        {/* Zero Online Workers Warning Banner */}
        {!workersQuery.isLoading && !hasOnlineWorker && (
          <Alert
            variant="warning"
            title="No Online Workers Detected"
            action={
              <Link to="/settings" className="btn btn-sm btn-outline">
                View Fleet Status
              </Link>
            }
          >
            Zero load-testing workers are currently heartbeating. Any newly launched tests will remain{' '}
            <code>queued</code> until a worker container comes online.
          </Alert>
        )}

        {/* Top KPI Cards */}
        <div className="grid grid-4" style={{ marginBottom: '1.5rem' }}>
          <MetricCard
            label="Registered Targets"
            value={targets.length}
            sub={
              <span>
                {targets.filter((t) => t.verificationStatus === 'verified').length} verified for testing
              </span>
            }
          />

          <MetricCard
            label="Active Tests"
            value={activeRuns.length}
            variant={activeRuns.length > 0 ? 'warning' : 'default'}
            sub={
              activeRuns.length > 0 ? (
                <span style={{ color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span className="pulse-dot" /> In progress
                </span>
              ) : (
                'Idle (no load running)'
              )
            }
          />

          <MetricCard
            label="Total Tests Executed"
            value={runsQuery.data?.total ?? completedRuns.length}
            sub="Lifetime test runs"
          />

          <MetricCard
            label="Worker Fleet Health"
            value={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    backgroundColor: fleetHealthy ? '#16a34a' : hasOnlineWorker ? '#d97706' : '#dc2626',
                    display: 'inline-block',
                  }}
                />
                {workersQuery.isLoading
                  ? 'CHECKING...'
                  : fleetHealthy
                  ? 'ONLINE'
                  : hasOnlineWorker
                  ? 'DEGRADED'
                  : 'OFFLINE'}
              </span>
            }
            variant={fleetHealthy ? 'success' : 'warning'}
            sub={
              workersQuery.isLoading
                ? 'Querying worker fleet...'
                : `${onlineWorkers.length} online (${busyWorkers.length} busy) • ${workersList.length} registered`
            }
          />
        </div>

        {/* Empty state if no targets */}
        {targets.length === 0 ? (
          <EmptyState
            title="No Targets Configured"
            description="Register a website, staging environment, or API host to begin authorized load testing with safe ceilings."
            icon="🌐"
            action={
              <Link to="/targets" className="btn btn-primary btn-lg">
                Add Your First Target
              </Link>
            }
          />
        ) : (
          <>
            {/* Most Recent Run Summary Card */}
            {mostRecentRun && (
              <Card style={{ marginBottom: '1.5rem', borderLeft: '4px solid var(--primary)' }}>
                <CardHeader>
                  <div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--gray-500)', textTransform: 'uppercase' }}>
                      Most Recent Execution
                    </span>
                    <CardTitle style={{ marginTop: '0.2rem' }}>
                      {mostRecentRun.targetName || 'Test Run'} —{' '}
                      <code style={{ fontSize: '0.9rem' }}>{mostRecentRun.id.slice(0, 8)}</code>
                    </CardTitle>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <RunStateBadge state={mostRecentRun.state} />
                    <OutcomeBadge outcome={mostRecentRun.outcome} />
                    <Link
                      to={['running', 'starting', 'stopping'].includes(mostRecentRun.state) ? '/runs/$id' : '/runs/$id/report'}
                      params={{ id: mostRecentRun.id }}
                      className="btn btn-sm btn-outline"
                    >
                      {['running', 'starting', 'stopping'].includes(mostRecentRun.state) ? 'Watch Live' : 'View Full Report'}
                    </Link>
                  </div>
                </CardHeader>
                <CardBody>
                  <div className="grid grid-4">
                    <div>
                      <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                        ENVIRONMENT
                      </div>
                      <EnvironmentBadge env={mostRecentRun.environment} />
                    </div>
                    <div>
                      <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                        STARTED AT
                      </div>
                      <span style={{ fontSize: '0.9rem', color: 'var(--gray-700)' }}>
                        {mostRecentRun.startedAt ? new Date(mostRecentRun.startedAt).toLocaleString() : 'Pending'}
                      </span>
                    </div>
                    <div>
                      <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                        P95 LATENCY
                      </div>
                      <span style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--gray-900)' }}>
                        {(mostRecentRun as any)?.summary?.latencies?.p95Ms
                          ? `${Math.round((mostRecentRun as any).summary.latencies.p95Ms)} ms`
                          : 'View Report'}
                      </span>
                    </div>
                    <div>
                      <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                        OUTCOME / STATUS
                      </div>
                      <span style={{ fontSize: '0.9rem' }}>
                        {mostRecentRun.stopReason ? (
                          <span style={{ color: 'var(--danger)' }}>Stopped: {mostRecentRun.stopReason}</span>
                        ) : mostRecentRun.outcome ? (
                          mostRecentRun.outcome.toUpperCase()
                        ) : (
                          mostRecentRun.state
                        )}
                      </span>
                    </div>
                  </div>
                </CardBody>
              </Card>
            )}

            {/* Recent Runs Table (last 5) */}
            <Card>
              <CardHeader>
                <CardTitle>Recent Test Runs</CardTitle>
                <Link to="/runs" className="btn btn-sm btn-outline">
                  View All History →
                </Link>
              </CardHeader>
              <CardBody>
                {runs.length === 0 ? (
                  <p style={{ color: 'var(--gray-500)', textAlign: 'center', padding: '2rem 0' }}>
                    No test runs have been executed yet.
                  </p>
                ) : (
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Date & Time</th>
                          <th>Target</th>
                          <th>Environment</th>
                          <th>State</th>
                          <th>Outcome</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {runs.slice(0, 5).map((run) => (
                          <tr key={run.id}>
                            <td>
                              <span style={{ fontWeight: 500 }}>
                                {run.startedAt ? new Date(run.startedAt).toLocaleString() : new Date(run.createdAt).toLocaleString()}
                              </span>
                            </td>
                            <td>
                              <span style={{ fontWeight: 600 }}>{run.targetName}</span>
                            </td>
                            <td>
                              <EnvironmentBadge env={run.environment} />
                            </td>
                            <td>
                              <RunStateBadge state={run.state} />
                            </td>
                            <td>
                              <OutcomeBadge outcome={run.outcome} />
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '0.5rem' }}>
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
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardBody>
            </Card>

            {/* Quick Targets Overview */}
            <Card>
              <CardHeader>
                <CardTitle>Configured Targets</CardTitle>
                <Link to="/targets" className="btn btn-sm btn-outline">
                  Manage Targets →
                </Link>
              </CardHeader>
              <CardBody>
                <div className="table-container">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Target Name</th>
                        <th>Base URL</th>
                        <th>Environment</th>
                        <th>Verification Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {targets.slice(0, 4).map((target) => (
                        <tr key={target.id}>
                          <td>
                            <strong>{target.name}</strong>
                          </td>
                          <td>
                            <code>{target.baseUrl}</code>
                          </td>
                          <td>
                            <EnvironmentBadge env={target.environment} />
                          </td>
                          <td>
                            <StatusBadge status={target.verificationStatus} />
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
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
              </CardBody>
            </Card>
          </>
        )}
      </div>
      <Modal
        isOpen={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        title={isEmergencyActive ? 'Deactivate Emergency Stop' : 'Confirm Emergency Stop Activation'}
      >
        <div style={{ marginBottom: '1rem' }}>
          {isEmergencyActive ? (
            <p style={{ margin: 0, color: 'var(--gray-700)' }}>
              Deactivate the global emergency stop and resume normal load testing operations?
            </p>
          ) : (
            <p style={{ margin: 0, color: 'var(--danger-text)' }}>
              ⚠️ WARNING: Activating emergency stop will immediately terminate all active tests system-wide and prevent
              new tests from starting.
            </p>
          )}
        </div>
        {!isEmergencyActive && (
          <div style={{ marginBottom: '1.25rem' }}>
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
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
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
            className={`btn ${isEmergencyActive ? 'btn-success' : 'btn-danger'}`}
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
        </div>
      </Modal>
    </div>
  );
}
