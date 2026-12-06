import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listAuditEvents } from '../api/audit.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { Spinner } from '../components/Spinner.js';
import { EmptyState } from '../components/EmptyState.js';
import { Alert } from '../components/Alert.js';

export function AuditLogPage(): React.ReactElement {
  const [page, setPage] = useState(1);
  const limit = 20;

  const [actionFilter, setActionFilter] = useState('');
  const [actorFilter, setActorFilter] = useState('');
  const [targetTypeFilter, setTargetTypeFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  // Applied filters (updated on submit or clear)
  const [applied, setApplied] = useState<{
    action?: string;
    actorId?: string;
    targetType?: string;
    from?: string;
    to?: string;
  }>({});

  const auditQuery = useQuery({
    queryKey: ['audit-events', page, limit, applied],
    queryFn: () =>
      listAuditEvents({
        page,
        limit,
        ...applied,
      }),
  });

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    const next: {
      action?: string;
      actorId?: string;
      targetType?: string;
      from?: string;
      to?: string;
    } = {};
    if (actionFilter.trim()) next.action = actionFilter.trim();
    if (actorFilter.trim()) next.actorId = actorFilter.trim();
    if (targetTypeFilter) next.targetType = targetTypeFilter;
    if (fromFilter) next.from = new Date(fromFilter).toISOString();
    if (toFilter) next.to = new Date(toFilter).toISOString();
    setApplied(next);
  };

  const handleClearFilters = () => {
    setActionFilter('');
    setActorFilter('');
    setTargetTypeFilter('');
    setFromFilter('');
    setToFilter('');
    setPage(1);
    setApplied({});
  };

  const events = auditQuery.data?.events ?? [];
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div style={{ paddingBottom: '3rem' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <p className="page-subtitle">Immutable record of authentication, target, profile, and test run actions</p>
        </div>
      </div>

      <div className="page-body">
        {/* Filter Bar */}
        <Card style={{ marginBottom: '1.5rem' }}>
          <CardHeader>
            <CardTitle>Filter Audit Events</CardTitle>
          </CardHeader>
          <CardBody>
            <form onSubmit={handleApplyFilters}>
              <div className="grid grid-3" style={{ gap: '1rem', marginBottom: '1rem' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="audit-action" className="form-label">
                    Action
                  </label>
                  <input
                    id="audit-action"
                    type="text"
                    className="form-input"
                    value={actionFilter}
                    onChange={(e) => setActionFilter(e.target.value)}
                    placeholder="e.g. profile.created, run.started"
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="audit-actor" className="form-label">
                    Actor (Email or User ID)
                  </label>
                  <input
                    id="audit-actor"
                    type="text"
                    className="form-input"
                    value={actorFilter}
                    onChange={(e) => setActorFilter(e.target.value)}
                    placeholder="e.g. admin@example.com"
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="audit-target-type" className="form-label">
                    Target Type
                  </label>
                  <select
                    id="audit-target-type"
                    className="form-select"
                    value={targetTypeFilter}
                    onChange={(e) => setTargetTypeFilter(e.target.value)}
                  >
                    <option value="">All types</option>
                    <option value="target">target</option>
                    <option value="run">run</option>
                    <option value="profile">profile</option>
                    <option value="user">user</option>
                    <option value="settings">settings</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="audit-from" className="form-label">
                    From Timestamp
                  </label>
                  <input
                    id="audit-from"
                    type="datetime-local"
                    className="form-input"
                    value={fromFilter}
                    onChange={(e) => setFromFilter(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="audit-to" className="form-label">
                    To Timestamp
                  </label>
                  <input
                    id="audit-to"
                    type="datetime-local"
                    className="form-input"
                    value={toFilter}
                    onChange={(e) => setToFilter(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button type="submit" className="btn btn-primary btn-sm">
                  Apply Filters
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={handleClearFilters}>
                  Clear Filters
                </button>
              </div>
            </form>
          </CardBody>
        </Card>

        {auditQuery.isError && (
          <Alert variant="danger" title="Failed to load audit events">
            {(auditQuery.error as Error)?.message || 'An unexpected error occurred.'}
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Events ({total})</CardTitle>
            <span style={{ fontSize: '0.85rem', color: 'var(--gray-500)' }}>
              Page {page} of {totalPages}
            </span>
          </CardHeader>
          <CardBody style={{ padding: 0 }}>
            {auditQuery.isLoading ? (
              <div style={{ padding: '3rem', display: 'flex', justifyContent: 'center' }}>
                <Spinner size="md" label="Loading audit log..." />
              </div>
            ) : events.length === 0 ? (
              <div style={{ padding: '2rem' }}>
                <EmptyState
                  title="No Audit Events Found"
                  description="No audit events match the current filter criteria."
                  icon="📜"
                />
              </div>
            ) : (
              <>
                <div className="table-container">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Action</th>
                        <th>Actor</th>
                        <th>Target</th>
                        <th>Metadata</th>
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((ev) => (
                        <tr key={ev.id}>
                          <td style={{ whiteSpace: 'nowrap', fontSize: '0.85rem', color: 'var(--gray-700)' }}>
                            {new Date(ev.createdAt).toLocaleString()}
                          </td>
                          <td>
                            <code style={{ fontSize: '0.82rem', fontWeight: 600 }}>{ev.action}</code>
                          </td>
                          <td style={{ fontSize: '0.85rem' }}>
                            {ev.actorEmail ? (
                              <span>{ev.actorEmail}</span>
                            ) : ev.actorId ? (
                              <code>{ev.actorId.slice(0, 8)}…</code>
                            ) : (
                              <span style={{ color: 'var(--gray-500)' }}>system</span>
                            )}
                          </td>
                          <td style={{ fontSize: '0.85rem' }}>
                            {ev.targetType ? (
                              <span>
                                <span className="badge badge-info" style={{ marginRight: '0.35rem' }}>
                                  {ev.targetType}
                                </span>
                                {(ev.targetRefId || ev.runId) && (
                                  <code>{(ev.targetRefId || ev.runId || '').slice(0, 8)}…</code>
                                )}
                              </span>
                            ) : (
                              <span style={{ color: 'var(--gray-500)' }}>—</span>
                            )}
                          </td>
                          <td style={{ maxWidth: '320px' }}>
                            {ev.metadata ? (
                              <code
                                style={{
                                  fontSize: '0.75rem',
                                  display: 'block',
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                  color: 'var(--gray-700)',
                                }}
                              >
                                {JSON.stringify(ev.metadata)}
                              </code>
                            ) : (
                              <span style={{ color: 'var(--gray-500)' }}>—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '1rem 1.25rem',
                    borderTop: '1px solid var(--border-color)',
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    ← Previous
                  </button>
                  <span style={{ fontSize: '0.85rem', color: 'var(--gray-600)' }}>
                    Showing {events.length} of {total} events
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next →
                  </button>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
