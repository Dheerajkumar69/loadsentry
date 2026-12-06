import React, { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listTargets } from '../api/targets.js';
import { listProfiles } from '../api/profiles.js';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  triggerSchedule,
  updateSchedule,
} from '../api/schedules.js';
import { Card, CardBody, CardHeader, CardTitle } from '../components/Card.js';
import { Alert } from '../components/Alert.js';
import { Badge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';
import { Modal } from '../components/Modal.js';

export function SchedulesPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [targetId, setTargetId] = useState('');
  const [profileId, setProfileId] = useState('');
  const [cronExpression, setCronExpression] = useState('0 * * * *');
  const [path, setPath] = useState('/');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const schedulesQuery = useQuery({ queryKey: ['schedules'], queryFn: listSchedules });
  const targetsQuery = useQuery({ queryKey: ['targets'], queryFn: listTargets });
  const profilesQuery = useQuery({ queryKey: ['profiles'], queryFn: listProfiles });

  const createMutation = useMutation({
    mutationFn: () =>
      createSchedule({
        name,
        targetId,
        profileId,
        cronExpression,
        config: { path: path || '/' },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
      setName('');
      setErrorMsg(null);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      updateSchedule(id, { enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['schedules'] }),
  });

  const triggerMutation = useMutation({
    mutationFn: triggerSchedule,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
      setErrorMsg(null);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteSchedule,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
      setDeleteId(null);
    },
  });

  const schedules = schedulesQuery.data ?? [];
  const targets = targetsQuery.data ?? [];
  const profiles = profilesQuery.data ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Scheduled Load Tests</h1>
          <p className="page-subtitle">
            Automate recurring regression tests with cron schedules and baseline comparisons
          </p>
        </div>
      </div>

      {errorMsg && (
        <Alert variant="danger" style={{ marginBottom: '1rem' }}>
          {errorMsg}
        </Alert>
      )}

      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <CardTitle>Create Recurring Schedule</CardTitle>
        </CardHeader>
        <CardBody>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="grid grid-3"
            style={{ gap: '1rem', alignItems: 'end' }}
          >
            <div>
              <label className="form-label">Schedule Name</label>
              <input
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Hourly API Smoke Check"
                required
              />
            </div>
            <div>
              <label className="form-label">Target</label>
              <select
                className="form-select"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                required
              >
                <option value="">Select target...</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.environment})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">Test Profile</label>
              <select
                className="form-select"
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
                required
              >
                <option value="">Select profile...</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">Cron Expression (UTC)</label>
              <input
                type="text"
                className="form-input"
                value={cronExpression}
                onChange={(e) => setCronExpression(e.target.value)}
                placeholder="0 * * * * or @daily"
                required
              />
            </div>
            <div>
              <label className="form-label">Target Path</label>
              <input
                type="text"
                className="form-input"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/"
              />
            </div>
            <div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={createMutation.isPending}
                style={{ width: '100%' }}
              >
                {createMutation.isPending ? <Spinner size="sm" /> : '+ Create Schedule'}
              </button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured Schedules ({schedules.length})</CardTitle>
        </CardHeader>
        <CardBody>
          {schedulesQuery.isLoading ? (
            <Spinner />
          ) : schedules.length === 0 ? (
            <p style={{ color: 'var(--gray-500)' }}>No recurring schedules configured yet.</p>
          ) : (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Target / Profile</th>
                    <th>Cron (UTC)</th>
                    <th>Status</th>
                    <th>Next Run</th>
                    <th>Baseline</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                        {s.lastError && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--danger)' }}>
                            {s.lastError}
                          </div>
                        )}
                      </td>
                      <td>
                        <div>{s.targetName}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>
                          {s.profileName}
                        </div>
                      </td>
                      <td>
                        <code>{s.cronExpression}</code>
                      </td>
                      <td>
                        <Badge variant={s.enabled ? 'verified' : 'default'}>
                          {s.enabled ? 'Enabled' : 'Paused'}
                        </Badge>
                      </td>
                      <td style={{ fontSize: '0.85rem' }}>
                        {s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : '—'}
                      </td>
                      <td style={{ fontSize: '0.85rem' }}>
                        {s.lastRunId && s.previousRunId ? (
                          <Link
                            to="/runs/$id/compare"
                            params={{ id: s.lastRunId }}
                            search={{ baseline: s.previousRunId }}
                            className="btn btn-secondary btn-sm"
                          >
                            Compare vs Prev
                          </Link>
                        ) : s.lastRunId ? (
                          <Link
                            to="/runs/$id/report"
                            params={{ id: s.lastRunId }}
                            className="btn btn-secondary btn-sm"
                          >
                            Last Report
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => triggerMutation.mutate(s.id)}
                          >
                            Run Now
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              toggleMutation.mutate({ id: s.id, enabled: !s.enabled })
                            }
                          >
                            {s.enabled ? 'Pause' : 'Resume'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setDeleteId(s.id)}
                          >
                            Delete
                          </button>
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

      <Modal
        isOpen={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Delete Schedule"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteId(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
            >
              Delete
            </button>
          </>
        }
      >
        <p>Are you sure you want to delete this scheduled test?</p>
      </Modal>
    </div>
  );
}
