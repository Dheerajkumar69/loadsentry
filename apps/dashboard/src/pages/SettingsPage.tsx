import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { getEmergencyStop, setEmergencyStop, getServerLimits } from '../api/settings.js';
import { listWorkers, isWorkerOnline } from '../api/workers.js';
import { changePassword } from '../api/auth.js';
import { useAuth } from '../hooks/useAuth.js';
import { AdminManagementCards } from '../components/AdminManagementCards.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { Modal } from '../components/Modal.js';

export function SettingsPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [stopReason, setStopReason] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const emergencyQuery = useQuery({
    queryKey: ['settings', 'emergency-stop'],
    queryFn: getEmergencyStop,
    refetchInterval: 5000,
  });

  const limitsQuery = useQuery({
    queryKey: ['settings', 'limits'],
    queryFn: getServerLimits,
  });

  const workersQuery = useQuery({
    queryKey: ['workers'],
    queryFn: listWorkers,
    refetchInterval: 5000,
  });

  const passwordMutation = useMutation({
    mutationFn: changePassword,
    onSuccess: (res) => {
      setPasswordError(null);
      setPasswordSuccess(res.message || 'Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    },
    onError: (err: Error) => {
      setPasswordSuccess(null);
      setPasswordError(err.message || 'Failed to update password');
    },
  });

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (newPassword.length < 12) {
      setPasswordError('New password must be at least 12 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    passwordMutation.mutate({ currentPassword, newPassword });
  };

  const emergencyMutation = useMutation({
    mutationFn: ({ active, reason }: { active: boolean; reason?: string }) =>
      setEmergencyStop(active, reason),
    onSuccess: () => {
      setShowConfirmModal(false);
      setStopReason('');
      queryClient.invalidateQueries({ queryKey: ['settings', 'emergency-stop'] });
    },
  });

  const isEmergencyActive = emergencyQuery.data?.active ?? false;
  const activatedAt = emergencyQuery.data?.activatedAt;
  const activeReason = emergencyQuery.data?.reason;

  const handleToggleEmergency = () => {
    if (isEmergencyActive) {
      // Deactivating can be done immediately
      emergencyMutation.mutate({ active: false, reason: 'Deactivated by operator' });
    } else {
      // Activating requires confirmation
      setShowConfirmModal(true);
    }
  };

  return (
    <div style={{ paddingBottom: '3rem', maxWidth: '960px', margin: '0 auto' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>System Settings & Controls</h1>
        <p style={{ margin: '0.25rem 0 0 0', color: 'var(--gray-600)' }}>
          Deployment-level safety policies, global emergency controls, and worker status.
        </p>
      </div>

      {/* Global Emergency Stop Section */}
      <Card
        style={{
          marginBottom: '1.5rem',
          borderLeft: isEmergencyActive ? '4px solid var(--danger)' : '4px solid var(--success)',
        }}
      >
        <CardHeader>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <CardTitle>Global Emergency Stop</CardTitle>
            <span className={`badge ${isEmergencyActive ? 'badge-danger' : 'badge-success'}`}>
              {isEmergencyActive ? '🛑 EMERGENCY STOP ACTIVE' : '✓ Normal Operation'}
            </span>
          </div>
        </CardHeader>
        <CardBody>
          <p style={{ margin: '0 0 1rem 0', color: 'var(--gray-700)' }}>
            When activated, all running tests are immediately commanded to stop, queued tests are aborted, and no new
            tests can be created or launched until explicitly deactivated.
          </p>

          {isEmergencyActive && (
            <div
              style={{
                padding: '1rem',
                background: 'var(--danger-light)',
                border: '1px solid var(--danger)',
                borderRadius: 'var(--radius)',
                color: 'var(--danger-text)',
                marginBottom: '1rem',
              }}
            >
              <strong>Status: ACTIVE</strong>
              <div style={{ fontSize: '0.875rem', marginTop: '0.25rem' }}>
                Activated on: {activatedAt ? new Date(activatedAt).toLocaleString() : 'Recently'}
              </div>
              {activeReason && (
                <div style={{ fontSize: '0.875rem', marginTop: '0.25rem' }}>
                  Reason: <em>"{activeReason}"</em>
                </div>
              )}
            </div>
          )}

          <div>
            <button
              type="button"
              className={`btn ${isEmergencyActive ? 'btn-success' : 'btn-danger'}`}
              onClick={handleToggleEmergency}
              disabled={emergencyMutation.isPending}
            >
              {emergencyMutation.isPending ? (
                <Spinner size="sm" />
              ) : isEmergencyActive ? (
                '✓ Deactivate Emergency Stop'
              ) : (
                '🛑 ACTIVATE EMERGENCY STOP'
              )}
            </button>
          </div>
        </CardBody>
      </Card>

      {/* Deployment Ceilings */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <CardTitle>Enforced Safety Ceilings (Server-Side)</CardTitle>
        </CardHeader>
        <CardBody style={{ padding: 0 }}>
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Control Parameter</th>
                  <th>Configured Limit</th>
                  <th>Scope</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Max Concurrent Tests</strong></td>
                  <td><code>{limitsQuery.data?.maxConcurrentTests ?? 1} active test{(limitsQuery.data?.maxConcurrentTests ?? 1) !== 1 ? 's' : ''}</code></td>
                  <td>Global deployment limit</td>
                </tr>
                <tr>
                  <td><strong>Max Request Rate</strong></td>
                  <td><code>{limitsQuery.data?.maxRequestsPerSecond ?? '—'} requests / second</code></td>
                  <td>Worker throttle ceiling</td>
                </tr>
                <tr>
                  <td><strong>Max Duration</strong></td>
                  <td><code>{limitsQuery.data?.maxDurationSeconds ?? '—'} seconds</code></td>
                  <td>Execution timeout</td>
                </tr>
                <tr>
                  <td><strong>Max Virtual Users</strong></td>
                  <td><code>{limitsQuery.data?.maxVirtualUsers ?? '—'} VUs</code></td>
                  <td>Child process threads</td>
                </tr>
                <tr>
                  <td><strong>Max Request Budget</strong></td>
                  <td><code>{limitsQuery.data?.maxTotalRequests?.toLocaleString() ?? '—'} total requests</code></td>
                  <td>Single run budget limit</td>
                </tr>
                <tr>
                  <td><strong>Egress Proxy Policy</strong></td>
                  <td><code>Approved origins only</code></td>
                  <td>Private / loopback / metadata blocked</td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      {/* Worker Fleet Status */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <CardTitle>Worker Fleet Status</CardTitle>
            <span className="badge badge-info">
              {(workersQuery.data ?? []).filter((w) => isWorkerOnline(w)).length} / {(workersQuery.data ?? []).length} Online
            </span>
          </div>
        </CardHeader>
        <CardBody>
          {workersQuery.isLoading ? (
            <Spinner size="sm" label="Loading worker fleet..." />
          ) : (workersQuery.data ?? []).length === 0 ? (
            <Alert variant="warning" title="No Workers Registered">
              No worker nodes have sent a heartbeat yet. Queued tests will remain pending until a worker starts.
            </Alert>
          ) : (
            <>
              {(workersQuery.data ?? []).filter((w) => isWorkerOnline(w)).length === 0 && (
                <Alert variant="warning" title="All Registered Workers Offline">
                  None of the registered workers have reported a recent heartbeat. Check worker container logs.
                </Alert>
              )}
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Worker ID / Name</th>
                      <th>Status</th>
                      <th>Current Run</th>
                      <th>Max VUs</th>
                      <th>Last Heartbeat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(workersQuery.data ?? []).map((w) => {
                      const online = isWorkerOnline(w);
                      const displayStatus = online ? w.status : 'offline';
                      const badgeClass =
                        displayStatus === 'busy'
                          ? 'badge-warning'
                          : displayStatus === 'idle'
                          ? 'badge-success'
                          : 'badge-danger';
                      return (
                        <tr key={w.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{w.name || w.id}</div>
                            {w.name && w.name !== w.id && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>
                                <code>{w.id}</code>
                              </div>
                            )}
                          </td>
                          <td>
                            <span className={`badge ${badgeClass}`}>{displayStatus.toUpperCase()}</span>
                          </td>
                          <td>
                            {w.currentRunId ? (
                              <Link to="/runs/$id" params={{ id: w.currentRunId }} style={{ fontFamily: 'monospace' }}>
                                {w.currentRunId.slice(0, 8)}…
                              </Link>
                            ) : (
                              <span style={{ color: 'var(--gray-500)' }}>—</span>
                            )}
                          </td>
                          <td>
                            <code>{w.maxVirtualUsers} VUs</code>
                          </td>
                          <td style={{ fontSize: '0.85rem', color: 'var(--gray-600)' }}>
                            {w.lastHeartbeatAt ? new Date(w.lastHeartbeatAt).toLocaleString() : 'Never'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardBody>
      </Card>

      {/* Operator Account */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <CardTitle>Administrator Session</CardTitle>
        </CardHeader>
        <CardBody>
          <div className="grid grid-2" style={{ gap: '1rem' }}>
            <div>
              <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                AUTHENTICATED USER
              </div>
              <div style={{ fontWeight: 600 }}>{user?.email ?? 'admin'}</div>
            </div>
            <div>
              <div className="form-label" style={{ fontSize: '0.75rem', marginBottom: 2 }}>
                ROLE
              </div>
              <div><code>{user?.role ?? 'administrator'}</code></div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Security / Change Password */}
      <Card>
        <CardHeader>
          <CardTitle>Security — Change Password</CardTitle>
        </CardHeader>
        <CardBody>
          {passwordError && (
            <Alert variant="danger" title="Password Update Failed">
              {passwordError}
            </Alert>
          )}
          {passwordSuccess && (
            <Alert variant="success" title="Password Updated">
              {passwordSuccess}
            </Alert>
          )}
          <form onSubmit={handlePasswordSubmit} style={{ maxWidth: '420px' }}>
            <div className="form-group">
              <label htmlFor="current-password" className="form-label">
                Current Password
              </label>
              <input
                id="current-password"
                type="password"
                className="form-input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <div className="form-group">
              <label htmlFor="new-password" className="form-label">
                New Password (min 12 characters)
              </label>
              <input
                id="new-password"
                type="password"
                className="form-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={12}
                required
                autoComplete="new-password"
              />
            </div>
            <div className="form-group">
              <label htmlFor="confirm-new-password" className="form-label">
                Confirm New Password
              </label>
              <input
                id="confirm-new-password"
                type="password"
                className="form-input"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                minLength={12}
                required
                autoComplete="new-password"
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={passwordMutation.isPending}
            >
              {passwordMutation.isPending ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>
        </CardBody>
      </Card>

      {user?.role === 'admin' && <AdminManagementCards />}

      {/* Activation Confirmation Modal */}
      {showConfirmModal && (
        <Modal
          title="Confirm Emergency Stop Activation"
          isOpen={showConfirmModal}
          onClose={() => setShowConfirmModal(false)}
        >
          <div style={{ marginBottom: '1rem' }}>
            <p style={{ margin: 0, color: 'var(--danger-text)' }}>
              ⚠️ Are you sure you want to trigger the global emergency stop? This will immediately terminate all active
              load tests.
            </p>
          </div>
          <div style={{ marginBottom: '1.25rem' }}>
            <label htmlFor="emergency-reason" className="form-label">
              Reason for Emergency Stop
            </label>
            <input
              id="emergency-reason"
              type="text"
              className="form-input"
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
              placeholder="e.g. Target site instability detected"
              required
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setShowConfirmModal(false)}
              disabled={emergencyMutation.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => emergencyMutation.mutate({ active: true, reason: stopReason || 'Emergency stop triggered by operator' })}
              disabled={emergencyMutation.isPending}
            >
              {emergencyMutation.isPending ? <Spinner size="sm" /> : 'Confirm Emergency Stop'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
