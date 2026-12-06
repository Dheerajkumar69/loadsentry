import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getEmergencyStop, setEmergencyStop, getServerLimits } from '../api/settings.js';
import { useAuth } from '../hooks/useAuth.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { Spinner } from '../components/Spinner.js';
import { Modal } from '../components/Modal.js';

export function SettingsPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [stopReason, setStopReason] = useState('');

  const emergencyQuery = useQuery({
    queryKey: ['settings', 'emergency-stop'],
    queryFn: getEmergencyStop,
    refetchInterval: 5000,
  });

  const limitsQuery = useQuery({
    queryKey: ['settings', 'limits'],
    queryFn: getServerLimits,
  });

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

      {/* Operator Account */}
      <Card>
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
