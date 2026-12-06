import React, { useState } from 'react';
import { useParams, Link } from '@tanstack/react-router';
import { Zap } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getTarget, startVerification, checkVerification } from '../api/targets.js';
import { listRuns } from '../api/runs.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { StatusBadge, EnvironmentBadge, RunStateBadge, OutcomeBadge } from '../components/Badge.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';

export function TargetDetailPage(): React.ReactElement {
  const { id } = useParams({ strict: false }) as { id?: string };
  const targetId = id || '';
  const queryClient = useQueryClient();

  const [verificationFeedback, setVerificationFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const targetQuery = useQuery({
    queryKey: ['target', targetId],
    queryFn: () => getTarget(targetId),
    enabled: Boolean(targetId),
  });

  const runsQuery = useQuery({
    queryKey: ['runs', 'target', targetId],
    queryFn: () => listRuns({ targetId, limit: 10 }),
    enabled: Boolean(targetId),
  });

  const startVerificationMutation = useMutation({
    mutationFn: () => startVerification(targetId, 'dns-txt'),
    onSuccess: (verification) => {
      queryClient.invalidateQueries({ queryKey: ['target', targetId] });
      setVerificationFeedback({
        type: 'info',
        message: `DNS TXT challenge initiated. Add TXT record ${verification.dnsRecordName || `_loadsentry-challenge.${targetQuery.data?.normalizedHostname}`} with the value shown below.`,
      });
    },
    onError: (err: Error) => {
      setVerificationFeedback({
        type: 'error',
        message: err.message || 'Failed to start verification.',
      });
    },
  });

  const checkVerificationMutation = useMutation({
    mutationFn: () => checkVerification(targetId),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['target', targetId] });
      queryClient.invalidateQueries({ queryKey: ['targets'] });
      if (result.verified) {
        setVerificationFeedback({
          type: 'success',
          message: 'Target verified successfully! You may now launch load tests against this domain.',
        });
      } else {
        setVerificationFeedback({
          type: 'error',
          message: result.message || 'DNS TXT record not found yet. DNS changes can take up to a few minutes to propagate.',
        });
      }
    },
    onError: (err: Error) => {
      setVerificationFeedback({
        type: 'error',
        message: err.message || 'Verification check failed.',
      });
    },
  });

  if (targetQuery.isLoading) {
    return <Spinner center size="lg" label="Loading target details..." />;
  }

  const target = targetQuery.data;
  if (!target) {
    return (
      <div className="page-body">
        <Alert variant="danger" title="Target Not Found">
          Target with ID <code>{targetId}</code> could not be found or you do not have permission to view it.
        </Alert>
        <Link to="/targets" className="btn btn-outline" style={{ marginTop: '1rem' }}>
          ← Back to Targets
        </Link>
      </div>
    );
  }

  const isVerified = target.verificationStatus === 'verified';
  const isDev = target.environment === 'development';
  const canTest = isVerified || isDev;
  const isPending = target.verificationStatus === 'pending';

  // Default challenge record info if not populated
  const challengeRecordName =
    target.latestVerification?.dnsRecordName ||
    `_loadsentry-challenge.${target.normalizedHostname || new URL(target.baseUrl).hostname}`;
  const challengeRecordValue =
    target.latestVerification?.dnsRecordValue ||
    `loadsentry-verify-${target.id.replace(/-/g, '').slice(0, 16)}`;

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setVerificationFeedback({
      type: 'info',
      message: `Copied ${label} to clipboard!`,
    });
  };

  const runs = runsQuery.data?.runs ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.35rem' }}>
            <h1 className="page-title">{target.name}</h1>
            <EnvironmentBadge env={target.environment} />
            <StatusBadge status={target.verificationStatus} />
          </div>
          <p className="page-subtitle">
            Base URL: <code>{target.baseUrl}</code> &bull; Host: <code>{target.normalizedHostname || target.baseUrl}</code>
          </p>
        </div>
        <div className="page-actions">
          <Link to="/targets" className="btn btn-outline">
            ← Targets
          </Link>
          {canTest ? (
            <Link
              to="/tests/new"
              search={{ targetId: target.id }}
              className="btn btn-primary btn-lg"
            >
              <Zap className="h-4 w-4" aria-hidden="true" />
              <span>Start Load Test</span>
            </Link>
          ) : (
            <button
              type="button"
              className="btn btn-outline btn-lg"
              disabled
              title="Target must be verified before running load tests"
            >
              Start Load Test (Verification Required)
            </button>
          )}
        </div>
      </div>

      <div className="page-body">
        {verificationFeedback && (
          <Alert
            variant={
              verificationFeedback.type === 'error'
                ? 'danger'
                : verificationFeedback.type === 'success'
                ? 'success'
                : 'info'
            }
            style={{ marginBottom: '1.5rem' }}
          >
            {verificationFeedback.message}
          </Alert>
        )}

        {/* Verification Status Card */}
        <Card style={{ marginBottom: '1.5rem' }}>
          <CardHeader>
            <CardTitle>Domain Ownership & Verification</CardTitle>
            <StatusBadge status={target.verificationStatus} />
          </CardHeader>
          <CardBody>
            {isVerified ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '1rem',
                  padding: '1rem',
                  background: 'var(--success-light)',
                  borderRadius: 'var(--radius)',
                  color: 'var(--success-text)',
                }}
              >
                <div style={{ fontSize: '2rem' }}>🛡️</div>
                <div>
                  <h3 style={{ margin: 0, color: 'var(--success-text)' }}>Ownership Verified</h3>
                  <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem' }}>
                    This target domain was verified on {target.verifiedAt ? new Date(target.verifiedAt).toLocaleDateString() : 'Active'}.
                    Authorized tests can be safely launched up to configured ceilings.
                  </p>
                </div>
              </div>
            ) : isDev ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '1rem',
                  padding: '1rem',
                  background: 'var(--info-light)',
                  borderRadius: 'var(--radius)',
                  color: 'var(--info-text)',
                }}
              >
                <div style={{ fontSize: '1.75rem' }}>ℹ️</div>
                <div>
                  <h3 style={{ margin: 0, color: 'var(--info-text)' }}>Development Target</h3>
                  <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem' }}>
                    Development targets do not require external DNS verification. You can launch tests directly.
                  </p>
                </div>
              </div>
            ) : isPending ? (
              <div>
                <Alert variant="warning" title="DNS TXT Verification in Progress">
                  To verify domain control, create a DNS TXT record with your domain registrar or DNS provider:
                </Alert>

                <div
                  style={{
                    background: 'var(--gray-50)',
                    padding: '1.25rem',
                    borderRadius: 'var(--radius)',
                    border: '1px solid var(--gray-200)',
                    marginBottom: '1.25rem',
                  }}
                >
                  <div style={{ marginBottom: '1rem' }}>
                    <div className="form-label" style={{ fontSize: '0.8rem', color: 'var(--gray-500)' }}>
                      DNS RECORD TYPE
                    </div>
                    <code style={{ fontSize: '1rem', fontWeight: 600 }}>TXT</code>
                  </div>

                  <div style={{ marginBottom: '1rem' }}>
                    <div className="form-label" style={{ fontSize: '0.8rem', color: 'var(--gray-500)' }}>
                      RECORD NAME / HOST
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <code style={{ fontSize: '0.95rem', flex: 1, padding: '0.5rem' }}>
                        {challengeRecordName}
                      </code>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => copyToClipboard(challengeRecordName, 'Record Name')}
                      >
                        Copy
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="form-label" style={{ fontSize: '0.8rem', color: 'var(--gray-500)' }}>
                      RECORD VALUE / CONTENT
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <code style={{ fontSize: '0.95rem', flex: 1, padding: '0.5rem' }}>
                        {challengeRecordValue}
                      </code>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => copyToClipboard(challengeRecordValue, 'Record Value')}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => checkVerificationMutation.mutate()}
                    disabled={checkVerificationMutation.isPending}
                  >
                    {checkVerificationMutation.isPending ? (
                      <Spinner size="sm" label="Querying DNS..." />
                    ) : (
                      'Verify Now'
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => startVerificationMutation.mutate()}
                    disabled={startVerificationMutation.isPending}
                  >
                    Generate New Challenge Token
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ color: 'var(--gray-600)', marginBottom: '1.25rem' }}>
                  To protect internet infrastructure and prevent unauthorized load generation, LoadSentry requires
                  domain ownership verification before executing tests against staging or production environments.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => startVerificationMutation.mutate()}
                  disabled={startVerificationMutation.isPending}
                >
                  {startVerificationMutation.isPending ? (
                    <Spinner size="sm" label="Initiating..." />
                  ) : (
                    'Start Domain Verification'
                  )}
                </button>
              </div>
            )}
          </CardBody>
        </Card>

        {/* Target Details Grid */}
        <div className="grid grid-2" style={{ marginBottom: '1.5rem' }}>
          <Card>
            <CardHeader>
              <CardTitle>Configuration & Scope</CardTitle>
            </CardHeader>
            <CardBody>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    CANONICAL BASE URL
                  </span>
                  <code>{target.baseUrl}</code>
                </div>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    NORMALIZED HOSTNAME
                  </span>
                  <code>{target.normalizedHostname || 'Standardized Punycode'}</code>
                </div>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    AUTHORIZED PATHS
                  </span>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                    {(target.authorizedPaths || ['/']).map((p) => (
                      <code key={p}>{p}</code>
                    ))}
                  </div>
                  <div className="form-hint">Requests outside these paths are strictly blocked by the worker.</div>
                </div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Audit & Metadata</CardTitle>
            </CardHeader>
            <CardBody>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    TARGET ID
                  </span>
                  <code style={{ fontSize: '0.8rem' }}>{target.id}</code>
                </div>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    REGISTERED ON
                  </span>
                  <span style={{ fontSize: '0.9rem', color: 'var(--gray-800)' }}>
                    {new Date(target.createdAt).toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="form-label" style={{ fontSize: '0.75rem' }}>
                    LAST TESTED
                  </span>
                  <span style={{ fontSize: '0.9rem', color: 'var(--gray-800)' }}>
                    {target.lastTestedAt ? new Date(target.lastTestedAt).toLocaleString() : 'Never tested'}
                  </span>
                </div>
                {target.notes && (
                  <div>
                    <span className="form-label" style={{ fontSize: '0.75rem' }}>
                      OPERATOR NOTES
                    </span>
                    <p style={{ fontSize: '0.875rem', color: 'var(--gray-700)', margin: 0 }}>
                      {target.notes}
                    </p>
                  </div>
                )}
              </div>
            </CardBody>
          </Card>
        </div>

        {/* Historical Runs for this target */}
        <Card>
          <CardHeader>
            <CardTitle>Test Runs for this Target</CardTitle>
            {canTest && (
              <Link
                to="/tests/new"
                search={{ targetId: target.id }}
                className="btn btn-sm btn-primary"
              >
                + New Run
              </Link>
            )}
          </CardHeader>
          <CardBody>
            {runs.length === 0 ? (
              <p style={{ color: 'var(--gray-500)', textAlign: 'center', padding: '2rem 0' }}>
                No load tests have been executed for this target yet.
              </p>
            ) : (
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>State</th>
                      <th>Outcome</th>
                      <th>Duration</th>
                      <th>Stop Reason</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.startedAt ? new Date(r.startedAt).toLocaleString() : new Date(r.createdAt).toLocaleString()}</strong>
                        </td>
                        <td>
                          <RunStateBadge state={r.state} />
                        </td>
                        <td>
                          <OutcomeBadge outcome={r.outcome} />
                        </td>
                        <td>
                          {r.startedAt && r.completedAt
                            ? `${Math.round((new Date(r.completedAt).getTime() - new Date(r.startedAt).getTime()) / 1000)}s`
                            : 'N/A'}
                        </td>
                        <td>
                          <span style={{ fontSize: '0.85rem', color: 'var(--gray-600)' }}>
                            {r.stopReason || '—'}
                          </span>
                        </td>
                        <td>
                          <Link
                            to={['running', 'starting', 'stopping'].includes(r.state) ? '/runs/$id' : '/runs/$id/report'}
                            params={{ id: r.id }}
                            className="btn btn-sm btn-outline"
                          >
                            {['running', 'starting', 'stopping'].includes(r.state) ? 'Live' : 'Report'}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
