import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus, Trash2 } from 'lucide-react';
import { listTargets, createTarget, deleteTarget, type TargetCredentialsInput } from '../api/targets.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { StatusBadge, EnvironmentBadge } from '../components/Badge.js';
import { Modal } from '../components/Modal.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { EmptyState } from '../components/EmptyState.js';
import type { Environment } from '@loadsentry/shared-schemas';

export function TargetsPage(): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [environment, setEnvironment] = useState<Environment>('development');
  const [notes, setNotes] = useState('');
  const [authorizedPathsInput, setAuthorizedPathsInput] = useState('/');
  const [authType, setAuthType] = useState<'none' | 'bearer' | 'api_key' | 'basic' | 'cookie' | 'custom_header'>('none');
  const [authToken, setAuthToken] = useState('');
  const [authHeaderName, setAuthHeaderName] = useState('X-API-Key');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<{ id: string; name: string } | null>(null);

  const targetsQuery = useQuery({
    queryKey: ['targets'],
    queryFn: listTargets,
  });

  const createMutation = useMutation({
    mutationFn: createTarget,
    onSuccess: (newTarget) => {
      queryClient.invalidateQueries({ queryKey: ['targets'] });
      setIsAddModalOpen(false);
      resetForm();
      // Navigate to target detail to show verification instructions
      navigate({ to: '/targets/$id', params: { id: newTarget.id } });
    },
    onError: (err: Error) => {
      setFormError(err.message || 'Failed to create target.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteTarget,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['targets'] });
    },
  });

  const resetForm = () => {
    setName('');
    setBaseUrl('');
    setEnvironment('development');
    setNotes('');
    setAuthorizedPathsInput('/');
    setFormError(null);
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    let trimmedUrl = baseUrl.trim();
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      trimmedUrl = `https://${trimmedUrl}`;
    }

    try {
      new URL(trimmedUrl);
    } catch {
      setFormError('Please enter a valid URL (e.g. https://api.example.com).');
      return;
    }

    const paths = authorizedPathsInput
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
      .map((p) => (p.startsWith('/') ? p : `/${p}`));

    let credentials: TargetCredentialsInput | undefined;
    if (authType === 'bearer' && authToken.trim()) {
      credentials = { type: 'bearer', token: authToken.trim() };
    } else if (authType === 'api_key' && authToken.trim()) {
      credentials = { type: 'api_key', headerName: authHeaderName.trim() || 'X-API-Key', apiKey: authToken.trim() };
    } else if (authType === 'basic' && authUsername.trim()) {
      credentials = { type: 'basic', username: authUsername.trim(), password: authPassword };
    } else if (authType === 'cookie' && authToken.trim()) {
      credentials = { type: 'cookie', cookie: authToken.trim() };
    } else if (authType === 'custom_header' && authHeaderName.trim() && authToken.trim()) {
      credentials = { type: 'custom_header', headerName: authHeaderName.trim(), headerValue: authToken.trim() };
    }

    createMutation.mutate({
      name: name.trim(),
      baseUrl: trimmedUrl,
      environment,
      notes: notes.trim() || undefined,
      authorizedPaths: paths.length > 0 ? paths : ['/'],
      ...(credentials ? { credentials } : {}),
    });
  };

  const handleDelete = (id: string, targetName: string) => {
    setDeleteCandidate({ id, name: targetName });
  };

  const targets = targetsQuery.data ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Load Testing Targets</h1>
          <p className="page-subtitle">Authorized endpoints and domain verification management</p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              resetForm();
              setIsAddModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Target</span>
          </button>
        </div>
      </div>

      <div className="page-body">
        {targetsQuery.isLoading ? (
          <Spinner center size="lg" label="Loading registered targets..." />
        ) : targets.length === 0 ? (
          <EmptyState
            title="No Targets Configured"
            description="Add your first target domain or API host. Targets must be verified before running load tests in staging or production environments."
            icon="🎯"
            action={
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => setIsAddModalOpen(true)}
              >
                Add Your First Target
              </button>
            }
          />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Registered Targets ({targets.length})</CardTitle>
            </CardHeader>
            <CardBody>
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Hostname & Base URL</th>
                      <th>Environment</th>
                      <th>Verification Status</th>
                      <th>Last Test</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targets.map((target) => (
                      <tr key={target.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--gray-900)' }}>
                            <Link to="/targets/$id" params={{ id: target.id }}>
                              {target.name}
                            </Link>
                          </div>
                          {target.notes && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)', marginTop: 2 }}>
                              {target.notes.slice(0, 50)}
                              {target.notes.length > 50 ? '...' : ''}
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>
                            <code>{target.normalizedHostname || target.baseUrl}</code>
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--gray-400)' }}>
                            {target.baseUrl}
                          </div>
                        </td>
                        <td>
                          <EnvironmentBadge env={target.environment} />
                        </td>
                        <td>
                          <StatusBadge status={target.verificationStatus} />
                        </td>
                        <td>
                          <span style={{ fontSize: '0.85rem', color: 'var(--gray-600)' }}>
                            {target.lastTestedAt
                              ? new Date(target.lastTestedAt).toLocaleDateString()
                              : 'Never'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                            <Link
                              to="/targets/$id"
                              params={{ id: target.id }}
                              className="btn btn-sm btn-outline"
                            >
                              Details
                            </Link>
                            {target.verificationStatus === 'verified' && (
                              <Link
                                to="/tests/new"
                                search={{ targetId: target.id }}
                                className="btn btn-sm btn-primary"
                              >
                                Run Test
                              </Link>
                            )}
                            {target.verificationStatus === 'unverified' && (
                              <Link
                                to="/targets/$id"
                                params={{ id: target.id }}
                                className="btn btn-sm btn-outline"
                                style={{ color: 'var(--warning-text)', borderColor: 'var(--warning)' }}
                              >
                                Verify
                              </Link>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-outline border-transparent text-red-600 hover:bg-red-50 hover:border-red-200"
                              onClick={() => handleDelete(target.id, target.name)}
                              aria-label={`Delete target ${target.name}`}
                              title="Delete target"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
        )}
      </div>

      {/* Add Target Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title="Add New Target"
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setIsAddModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleAddSubmit}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? <Spinner size="sm" label="Creating..." /> : 'Add Target & Verify'}
            </button>
          </>
        }
      >
        {formError && (
          <Alert variant="danger" style={{ marginBottom: '1.25rem' }}>
            {formError}
          </Alert>
        )}

        <form onSubmit={handleAddSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="targetName">
              Target Name *
            </label>
            <input
              id="targetName"
              type="text"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Staging Customer API"
              required
            />
            <div className="form-hint">Descriptive label to identify this target.</div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="targetUrl">
              Base URL *
            </label>
            <input
              id="targetUrl"
              type="url"
              className="form-input"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://staging-api.example.com"
              required
            />
            <div className="form-hint">
              Must include protocol (https:// or http://). Private IP ranges (RFC 1918) are blocked.
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="environment">
              Environment *
            </label>
            <select
              id="environment"
              className="form-select"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as Environment)}
            >
              <option value="development">Development (No domain verification required)</option>
              <option value="staging">Staging (Verification required)</option>
              <option value="production">Production (Strict safety limits & verification required)</option>
            </select>
            <div className="form-hint">
              Production targets require explicit DNS challenge verification before load tests can start.
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="authorizedPaths">
              Authorized Paths (comma separated)
            </label>
            <input
              id="authorizedPaths"
              type="text"
              className="form-input"
              value={authorizedPathsInput}
              onChange={(e) => setAuthorizedPathsInput(e.target.value)}
              placeholder="/, /api/v1/search, /health"
            />
            <div className="form-hint">
              Restricts load generator execution strictly to approved URI prefixes.
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="authType">
              Authentication Preset (Optional, AES-256-GCM encrypted)
            </label>
            <select
              id="authType"
              className="form-select"
              value={authType}
              onChange={(e) => setAuthType(e.target.value as typeof authType)}
            >
              <option value="none">None (Public / Unauthenticated)</option>
              <option value="bearer">Bearer Token</option>
              <option value="api_key">API Key Header</option>
              <option value="basic">Basic Auth</option>
              <option value="cookie">Cookie Header</option>
              <option value="custom_header">Custom Header</option>
            </select>
            {authType === 'bearer' && (
              <input
                type="password"
                className="form-input"
                style={{ marginTop: '0.5rem' }}
                placeholder="Bearer token"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
              />
            )}
            {(authType === 'api_key' || authType === 'custom_header') && (
              <div className="grid grid-2" style={{ gap: '0.5rem', marginTop: '0.5rem' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Header name (e.g. X-API-Key)"
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                />
                <input
                  type="password"
                  className="form-input"
                  placeholder="Header value / API key"
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                />
              </div>
            )}
            {authType === 'basic' && (
              <div className="grid grid-2" style={{ gap: '0.5rem', marginTop: '0.5rem' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Username"
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value)}
                />
                <input
                  type="password"
                  className="form-input"
                  placeholder="Password"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                />
              </div>
            )}
            {authType === 'cookie' && (
              <input
                type="password"
                className="form-input"
                style={{ marginTop: '0.5rem' }}
                placeholder="Cookie string (e.g. session=abc123)"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
              />
            )}
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label" htmlFor="notes">
              Notes / Documentation (Optional)
            </label>
            <textarea
              id="notes"
              className="form-textarea"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Owner, Slack channel, maintenance windows..."
            />
          </div>
        </form>
      </Modal>

      {/* Delete Target Confirmation Modal */}
      <Modal
        isOpen={deleteCandidate !== null}
        onClose={() => setDeleteCandidate(null)}
        title="Delete Target"
      >
        <p style={{ margin: '0 0 1.25rem 0', color: 'var(--gray-700)' }}>
          Are you sure you want to delete target <strong>{deleteCandidate?.name}</strong>? Historical test runs will be
          preserved.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setDeleteCandidate(null)}
            disabled={deleteMutation.isPending}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              if (!deleteCandidate) return;
              deleteMutation.mutate(deleteCandidate.id, {
                onSettled: () => setDeleteCandidate(null),
              });
            }}
            disabled={deleteMutation.isPending}
          >
            {deleteMutation.isPending ? 'Deleting...' : 'Delete Target'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
