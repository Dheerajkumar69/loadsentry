import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Zap } from 'lucide-react';
import { listRuns } from '../api/runs.js';
import { listTargets } from '../api/targets.js';
import { Card, CardBody } from '../components/Card.js';
import { RunStateBadge, OutcomeBadge, EnvironmentBadge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';

export function RunsHistoryPage(): React.ReactElement {
  const [targetIdFilter, setTargetIdFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [page, setPage] = useState(1);
  const limit = 20;

  const targetsQuery = useQuery({
    queryKey: ['targets'],
    queryFn: listTargets,
  });

  const runsQuery = useQuery({
    queryKey: ['runs', { page, limit, targetId: targetIdFilter, state: stateFilter }],
    queryFn: () =>
      listRuns({
        page,
        limit,
        ...(targetIdFilter ? { targetId: targetIdFilter } : {}),
        ...(stateFilter ? { state: stateFilter } : {}),
      }),
    refetchInterval: 5000,
  });

  const runs = runsQuery.data?.runs ?? [];
  const total = runsQuery.data?.total ?? 0;
  const targets = targetsQuery.data ?? [];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '1.5rem',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>Test Run History</h1>
          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--gray-600)' }}>
            All historical test runs, durable measurements, and execution outcomes.
          </p>
        </div>
        <Link to="/tests/new" className="btn btn-primary">
          <Zap className="h-4 w-4" aria-hidden="true" />
          <span>Launch New Test</span>
        </Link>
      </div>

      {/* Filter Bar */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardBody>
          <div className="grid grid-3" style={{ gap: '1rem', alignItems: 'center' }}>
            <div>
              <label htmlFor="filter-target" className="form-label">
                Filter by Target
              </label>
              <select
                id="filter-target"
                className="form-input"
                value={targetIdFilter}
                onChange={(e) => {
                  setTargetIdFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Targets</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="filter-state" className="form-label">
                Filter by State
              </label>
              <select
                id="filter-state"
                className="form-input"
                value={stateFilter}
                onChange={(e) => {
                  setStateFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All States</option>
                <option value="running">Running</option>
                <option value="completed">Completed</option>
                <option value="aborted">Aborted</option>
                <option value="failed">Failed</option>
                <option value="interrupted">Interrupted</option>
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-end', height: '100%' }}>
              <span style={{ fontSize: '0.875rem', color: 'var(--gray-600)' }}>
                Showing <strong>{runs.length}</strong> of <strong>{total}</strong> runs
              </span>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Runs Table */}
      <Card>
        <CardBody style={{ padding: 0 }}>
          {runsQuery.isLoading ? (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
              <Spinner size="md" />
            </div>
          ) : runs.length === 0 ? (
            <p style={{ textAlign: 'center', padding: '3rem', color: 'var(--gray-500)', margin: 0 }}>
              No test runs match the selected filters.
            </p>
          ) : (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>Target / Environment</th>
                    <th>State</th>
                    <th>Outcome</th>
                    <th>Started At</th>
                    <th>Duration</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const isActive = ['queued', 'starting', 'running', 'stopping'].includes(r.state);
                    return (
                      <tr key={r.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{r.targetName || 'Test Run'}</div>
                          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.2rem' }}>
                            <EnvironmentBadge env={r.environment} />
                            <code style={{ fontSize: '0.75rem' }}>{r.id.slice(0, 8)}</code>
                          </div>
                        </td>
                        <td>
                          <RunStateBadge state={r.state} />
                        </td>
                        <td>
                          <OutcomeBadge outcome={r.outcome} />
                        </td>
                        <td>
                          <span style={{ fontSize: '0.85rem' }}>
                            {r.startedAt ? new Date(r.startedAt).toLocaleString() : 'Pending'}
                          </span>
                        </td>
                        <td>
                          <span style={{ fontSize: '0.85rem' }}>
                            {(r.effectiveLimits as Record<string, unknown>)?.['maxDurationSeconds']
                              ? `${(r.effectiveLimits as Record<string, unknown>)['maxDurationSeconds']}s max`
                              : '-'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.5rem' }}>
                            {isActive ? (
                              <Link to="/runs/$id" params={{ id: r.id }} className="btn btn-sm btn-primary">
                                Watch Live
                              </Link>
                            ) : (
                              <>
                                <Link
                                  to="/runs/$id/report"
                                  params={{ id: r.id }}
                                  className="btn btn-sm btn-outline"
                                >
                                  Report
                                </Link>
                                <Link
                                  to="/runs/$id/compare"
                                  params={{ id: r.id }}
                                  className="btn btn-sm btn-outline"
                                  title="Compare with another run"
                                >
                                  Compare
                                </Link>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
