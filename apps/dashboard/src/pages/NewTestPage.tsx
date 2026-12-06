import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { AlertTriangle, Search, CheckCircle2, Ban } from 'lucide-react';
import { listTargets } from '../api/targets.js';
import { listProfiles, createProfile, updateProfile, deleteProfile } from '../api/profiles.js';
import { previewRun, createRun, type RunPreviewResponse } from '../api/runs.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { EnvironmentBadge, StatusBadge } from '../components/Badge.js';
import { Modal } from '../components/Modal.js';

export function NewTestPage(): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Support pre-selecting target via query param ?targetId=...
  const search = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialTargetId = search?.get('targetId') ?? '';

  const [selectedTargetId, setSelectedTargetId] = useState(initialTargetId);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [path, setPath] = useState('/');
  const [method, setMethod] = useState<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'>('GET');
  const [headersText, setHeadersText] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [useMultiEndpoint, setUseMultiEndpoint] = useState(false);
  const [endpoints, setEndpoints] = useState<Array<{ path: string; method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'; weight: number; body?: string }>>([
    { path: '/', method: 'GET', weight: 0.7 },
    { path: '/health', method: 'GET', weight: 0.3 },
  ]);
  const [ratePerSecond, setRatePerSecond] = useState<number>(1);
  const [durationSeconds, setDurationSeconds] = useState<number>(30);
  const [maxVUs, setMaxVUs] = useState<number>(2);
  const [expectedStatus, setExpectedStatus] = useState<number>(200);
  const [confirmProductionRisk, setConfirmProductionRisk] = useState(false);

  const [preview, setPreview] = useState<RunPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [profileModalMode, setProfileModalMode] = useState<'create' | 'edit' | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [showDeleteProfileModal, setShowDeleteProfileModal] = useState(false);

  const targetsQuery = useQuery({
    queryKey: ['targets'],
    queryFn: listTargets,
  });

  const profilesQuery = useQuery({
    queryKey: ['profiles'],
    queryFn: listProfiles,
  });

  const targets = useMemo(() => targetsQuery.data ?? [], [targetsQuery.data]);
  const profiles = useMemo(() => profilesQuery.data ?? [], [profilesQuery.data]);

  // Auto-select first target and profile when loaded if not yet set
  useEffect(() => {
    if (!selectedTargetId && targets.length > 0) {
      const devOrVerified = targets.find((t) => t.verificationStatus === 'verified' || t.environment === 'development');
      setSelectedTargetId((devOrVerified ?? targets[0]!).id);
    }
  }, [targets, selectedTargetId]);

  useEffect(() => {
    if (!selectedProfileId && profiles.length > 0) {
      setSelectedProfileId(profiles[0]!.id);
    }
  }, [profiles, selectedProfileId]);

  // When profile selection changes, load default values
  useEffect(() => {
    if (!selectedProfileId) return;
    const profile = profiles.find((p) => p.id === selectedProfileId) as any;
    if (profile?.configuration) {
      const cfg = profile.configuration as Record<string, any>;
      if (cfg.ratePerSecond) setRatePerSecond(Number(cfg.ratePerSecond));
      if (cfg.durationSeconds) setDurationSeconds(Number(cfg.durationSeconds));
      if (cfg.maxVUs) setMaxVUs(Number(cfg.maxVUs));
      if (cfg.expectedStatus) setExpectedStatus(Number(cfg.expectedStatus));
    } else if (profile?.trafficLimits) {
      const cfg = profile.trafficLimits as Record<string, any>;
      if (cfg.maxRequestsPerSecond) setRatePerSecond(Number(cfg.maxRequestsPerSecond));
      if (cfg.maxDurationSeconds) setDurationSeconds(Number(cfg.maxDurationSeconds));
      if (cfg.maxVirtualUsers) setMaxVUs(Number(cfg.maxVirtualUsers));
    }
  }, [selectedProfileId, profiles]);

  const selectedTarget = targets.find((t) => t.id === selectedTargetId);
  const selectedProfile = profiles.find((p) => p.id === selectedProfileId);
  const isProduction = selectedTarget?.environment === 'production' || selectedTarget?.environment === 'staging';

  const createProfileMutation = useMutation({
    mutationFn: () => {
      const desc = profileDescription.trim();
      return createProfile({
        name: profileName.trim(),
        ...(desc ? { description: desc } : {}),
        profileType: 'custom',
        configuration: {
          ratePerSecond,
          durationSeconds,
          maxVUs,
          expectedStatus,
        },
      });
    },
    onSuccess: (created) => {
      setProfileModalMode(null);
      setProfileError(null);
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
      setSelectedProfileId(created.id);
    },
    onError: (err: Error) => {
      setProfileError(err.message || 'Failed to save custom profile');
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: () =>
      updateProfile(selectedProfileId, {
        name: profileName.trim(),
        description: profileDescription.trim() || null,
        configuration: {
          ...(selectedProfile?.configuration ?? {}),
          ratePerSecond,
          durationSeconds,
          maxVUs,
          expectedStatus,
        },
      }),
    onSuccess: () => {
      setProfileModalMode(null);
      setProfileError(null);
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err: Error) => {
      setProfileError(err.message || 'Failed to update custom profile');
    },
  });

  const deleteProfileMutation = useMutation({
    mutationFn: () => deleteProfile(selectedProfileId),
    onSuccess: () => {
      setShowDeleteProfileModal(false);
      setProfileError(null);
      const fallback = profiles.find((p) => p.id !== selectedProfileId);
      setSelectedProfileId(fallback?.id ?? '');
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err: Error) => {
      setProfileError(err.message || 'Failed to delete custom profile');
    },
  });

  const parseHeadersOrThrow = (): Record<string, string> | undefined => {
    if (!headersText.trim()) return undefined;
    const parsed = JSON.parse(headersText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Custom headers must be a JSON object of string key/value pairs');
    }
    return parsed as Record<string, string>;
  };

  const previewMutation = useMutation({
    mutationFn: () => {
      const headers = parseHeadersOrThrow();
      return previewRun({
        targetId: selectedTargetId,
        profileId: selectedProfileId,
        path,
        method,
        ...(headers ? { headers } : {}),
        ...(bodyText.trim() && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? { body: bodyText } : {}),
        ...(useMultiEndpoint ? { endpoints } : {}),
        ratePerSecond,
        durationSeconds,
        maxVUs,
        expectedStatus,
        confirmProductionRisk,
      });
    },
    onSuccess: (data) => {
      setPreview(data);
      setPreviewError(null);
    },
    onError: (err: any) => {
      setPreview(null);
      setPreviewError(err.message || 'Failed to generate test preview');
    },
  });

  const launchMutation = useMutation({
    mutationFn: () => {
      const headers = parseHeadersOrThrow();
      return createRun({
        targetId: selectedTargetId,
        profileId: selectedProfileId,
        path,
        method,
        ...(headers ? { headers } : {}),
        ...(bodyText.trim() && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? { body: bodyText } : {}),
        ...(useMultiEndpoint ? { endpoints } : {}),
        ratePerSecond,
        durationSeconds,
        maxVUs,
        expectedStatus,
        confirmProductionRisk,
      });
    },
    onSuccess: (run) => {
      navigate({ to: '/runs/$id', params: { id: run.id } });
    },
    onError: (err: any) => {
      setPreviewError(err.message || 'Failed to launch test run');
    },
  });

  if (targetsQuery.isLoading || profilesQuery.isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
        <Spinner size="lg" />
      </div>
    );
  }

  const handlePreview = (e: React.FormEvent) => {
    e.preventDefault();
    previewMutation.mutate();
  };

  const handleLaunch = () => {
    launchMutation.mutate();
  };

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto', paddingBottom: '3rem' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>Configure Load Test</h1>
        <p style={{ margin: '0.25rem 0 0 0', color: 'var(--gray-600)' }}>
          Design a bounded HTTP workload, preview deployment limits, and launch with safety controls.
        </p>
      </div>

      {previewError && (
        <Alert variant="danger" title="Safety Gate / Validation Error">
          {previewError}
        </Alert>
      )}

      <form onSubmit={handlePreview}>
        {/* Step 1: Target Selection */}
        <Card style={{ marginBottom: '1.5rem' }}>
          <CardHeader>
            <CardTitle>1. Select Target Website</CardTitle>
          </CardHeader>
          <CardBody>
            {targets.length === 0 ? (
              <p style={{ color: 'var(--gray-500)' }}>
                No targets registered. Please register and verify a target first.
              </p>
            ) : (
              <div className="grid grid-2" style={{ gap: '1rem', alignItems: 'center' }}>
                <div>
                  <label htmlFor="target-select" className="form-label">
                    Target
                  </label>
                  <select
                    id="target-select"
                    className="form-input"
                    value={selectedTargetId}
                    onChange={(e) => {
                      setSelectedTargetId(e.target.value);
                      setPreview(null);
                    }}
                  >
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.baseUrl}) — {t.environment.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedTarget && (
                  <div style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius)' }}>
                    <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.25rem' }}>
                      <EnvironmentBadge env={selectedTarget.environment} />
                      <StatusBadge status={selectedTarget.verificationStatus} />
                    </div>
                    <div style={{ fontSize: '0.875rem', color: 'var(--gray-600)' }}>
                      Origin: <code>{selectedTarget.baseUrl}</code>
                    </div>
                    {isProduction && selectedTarget.verificationStatus !== 'verified' && (
                      <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-red-600">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Production target unverified — load test cannot be launched.</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardBody>
        </Card>

        {/* Step 2: Workload Profile & Parameters */}
        <Card style={{ marginBottom: '1.5rem' }}>
          <CardHeader>
            <CardTitle>2. Workload Configuration</CardTitle>
          </CardHeader>
          <CardBody>
            <div style={{ marginBottom: '1rem' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '0.35rem',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                }}
              >
                <label htmlFor="profile-select" className="form-label" style={{ marginBottom: 0 }}>
                  Test Profile
                </label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setProfileError(null);
                      setProfileName('');
                      setProfileDescription('');
                      setProfileModalMode('create');
                    }}
                  >
                    + Save as Profile
                  </button>
                  {selectedProfile && !selectedProfile.isBuiltin && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          setProfileError(null);
                          setProfileName(selectedProfile.name);
                          setProfileDescription(selectedProfile.description ?? '');
                          setProfileModalMode('edit');
                        }}
                      >
                        Edit Profile
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          setProfileError(null);
                          setShowDeleteProfileModal(true);
                        }}
                      >
                        Delete Profile
                      </button>
                    </>
                  )}
                </div>
              </div>
              <select
                id="profile-select"
                className="form-input"
                value={selectedProfileId}
                onChange={(e) => {
                  setSelectedProfileId(e.target.value);
                  setPreview(null);
                }}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isBuiltin ? ' (Built-in)' : ' (Custom)'}
                    {p.description ? ` — ${p.description}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-3" style={{ gap: '1rem', marginBottom: '1rem' }}>
              <div>
                <label htmlFor="path-input" className="form-label">
                  Target Path
                </label>
                <input
                  id="path-input"
                  type="text"
                  className="form-input"
                  value={path}
                  onChange={(e) => {
                    setPath(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="/fast"
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>Primary endpoint path</span>
              </div>

              <div>
                <label htmlFor="method-select" className="form-label">
                  HTTP Method
                </label>
                <select
                  id="method-select"
                  className="form-select"
                  value={method}
                  onChange={(e) => {
                    setMethod(e.target.value as typeof method);
                    setPreview(null);
                  }}
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="PATCH">PATCH</option>
                  <option value="DELETE">DELETE</option>
                  <option value="HEAD">HEAD</option>
                </select>
              </div>

              <div>
                <label htmlFor="rps-input" className="form-label">
                  Rate (Req / Sec)
                </label>
                <input
                  id="rps-input"
                  type="number"
                  className="form-input"
                  min="0.1"
                  max="10"
                  step="0.5"
                  value={ratePerSecond}
                  onChange={(e) => {
                    setRatePerSecond(parseFloat(e.target.value) || 1);
                    setPreview(null);
                  }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>Max 5 rps default</span>
              </div>

              <div>
                <label htmlFor="duration-input" className="form-label">
                  Duration (Seconds)
                </label>
                <input
                  id="duration-input"
                  type="number"
                  className="form-input"
                  min="5"
                  max="180"
                  value={durationSeconds}
                  onChange={(e) => {
                    setDurationSeconds(parseInt(e.target.value, 10) || 30);
                    setPreview(null);
                  }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>Max 180s default</span>
              </div>
            </div>

            <div className="grid grid-2" style={{ gap: '1rem' }}>
              <div>
                <label htmlFor="vus-input" className="form-label">
                  Max Virtual Users (VUs)
                </label>
                <input
                  id="vus-input"
                  type="number"
                  className="form-input"
                  min="1"
                  max="10"
                  value={maxVUs}
                  onChange={(e) => {
                    setMaxVUs(parseInt(e.target.value, 10) || 2);
                    setPreview(null);
                  }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>Worker thread ceiling</span>
              </div>

              <div>
                <label htmlFor="status-input" className="form-label">
                  Expected HTTP Status
                </label>
                <input
                  id="status-input"
                  type="number"
                  className="form-input"
                  value={expectedStatus}
                  onChange={(e) => {
                    setExpectedStatus(parseInt(e.target.value, 10) || 200);
                    setPreview(null);
                  }}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--gray-500)' }}>Default 200 OK</span>
              </div>
            </div>

            <div className="grid grid-2" style={{ gap: '1rem', marginTop: '1rem' }}>
              <div>
                <label htmlFor="headers-input" className="form-label">
                  Custom Headers (JSON, max 20)
                </label>
                <textarea
                  id="headers-input"
                  className="form-input"
                  rows={2}
                  value={headersText}
                  onChange={(e) => {
                    setHeadersText(e.target.value);
                    setPreview(null);
                  }}
                  placeholder='{"Content-Type": "application/json", "X-Client": "loadsentry"}'
                  style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}
                />
              </div>
              {['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && (
                <div>
                  <label htmlFor="body-input" className="form-label">
                    Request Body (max 64 KB)
                  </label>
                  <textarea
                    id="body-input"
                    className="form-input"
                    rows={2}
                    value={bodyText}
                    onChange={(e) => {
                      setBodyText(e.target.value);
                      setPreview(null);
                    }}
                    placeholder='{"item": "widget", "qty": 1}'
                    style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}
                  />
                </div>
              )}
            </div>

            <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: 500, fontSize: '0.875rem' }}>
                <input
                  type="checkbox"
                  checked={useMultiEndpoint}
                  onChange={(e) => {
                    setUseMultiEndpoint(e.target.checked);
                    setPreview(null);
                  }}
                />
                Use Weighted Multi-Endpoint Scenario Mix
              </label>

              {useMultiEndpoint && (
                <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {endpoints.map((ep, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <select
                        className="form-select"
                        style={{ width: '110px' }}
                        value={ep.method}
                        onChange={(e) => {
                          const next = [...endpoints];
                          next[idx] = { ...ep, method: e.target.value as typeof ep.method };
                          setEndpoints(next);
                          setPreview(null);
                        }}
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                        <option value="DELETE">DELETE</option>
                        <option value="HEAD">HEAD</option>
                      </select>
                      <input
                        type="text"
                        className="form-input"
                        value={ep.path}
                        onChange={(e) => {
                          const next = [...endpoints];
                          next[idx] = { ...ep, path: e.target.value };
                          setEndpoints(next);
                          setPreview(null);
                        }}
                        placeholder="/api/items"
                      />
                      <input
                        type="number"
                        className="form-input"
                        style={{ width: '90px' }}
                        min="0.01"
                        max="100"
                        step="0.05"
                        value={ep.weight}
                        onChange={(e) => {
                          const next = [...endpoints];
                          next[idx] = { ...ep, weight: parseFloat(e.target.value) || 0.1 };
                          setEndpoints(next);
                          setPreview(null);
                        }}
                        title="Weight"
                      />
                      {endpoints.length > 1 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEndpoints(endpoints.filter((_, i) => i !== idx));
                            setPreview(null);
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  {endpoints.length < 20 && (
                    <div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEndpoints([...endpoints, { path: '/', method: 'GET', weight: 0.1 }]);
                          setPreview(null);
                        }}
                      >
                        + Add Endpoint
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ marginTop: '1.25rem', textAlign: 'right' }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={previewMutation.isPending || !selectedTargetId}
              >
                {previewMutation.isPending ? (
                  <Spinner size="sm" label="Validating..." />
                ) : (
                  <>
                    <Search className="h-4 w-4" aria-hidden="true" />
                    <span>Preview Workload &amp; Safety Limits</span>
                  </>
                )}
              </button>
            </div>
          </CardBody>
        </Card>
      </form>

      {/* Step 3: Workload Preview & Enforced Limits */}
      {preview && (
        <Card style={{ border: '2px solid var(--primary)', marginBottom: '1.5rem' }}>
          <CardHeader style={{ background: 'var(--gray-50)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <CardTitle>3. Workload Preview &amp; Verification</CardTitle>
              <span
                className={`badge ${preview.canStart ? 'badge-success' : 'badge-danger'}`}
                style={{ fontSize: '0.85rem' }}
              >
                {preview.canStart ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Approved for Execution</span>
                  </>
                ) : (
                  <>
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Launch Blocked</span>
                  </>
                )}
              </span>
            </div>
          </CardHeader>
          <CardBody>
            {preview.warnings && preview.warnings.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                {preview.warnings.map((w, idx) => (
                  <Alert key={idx} variant="warning">
                    {w}
                  </Alert>
                ))}
              </div>
            )}

            <div className="grid grid-3" style={{ gap: '1rem', marginBottom: '1.5rem' }}>
              <div style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)', textTransform: 'uppercase' }}>
                  Target Destination
                </div>
                <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                  <code>
                    {selectedTarget?.baseUrl}
                    {path}
                  </code>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--gray-600)', marginTop: '0.2rem' }}>Method: GET</div>
              </div>

              <div style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)', textTransform: 'uppercase' }}>
                  Effective Workload
                </div>
                <div style={{ fontWeight: 600, fontSize: '1.1rem' }}>
                  {preview.maxRequestsPerSecond} req/s × {preview.estimatedDurationSeconds}s
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--gray-600)', marginTop: '0.2rem' }}>
                  Max VUs: {preview.maxVirtualUsers}
                </div>
              </div>

              <div style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--gray-500)', textTransform: 'uppercase' }}>
                  Request Budget
                </div>
                <div style={{ fontWeight: 600, fontSize: '1.1rem', color: 'var(--primary)' }}>
                  {preview.maxTotalRequests} requests
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--gray-600)', marginTop: '0.2rem' }}>
                  Bounded Ceiling Enforced
                </div>
              </div>
            </div>

            {isProduction && (
              <div
                style={{
                  padding: '1rem',
                  background: 'var(--warning-light)',
                  border: '1px solid var(--warning)',
                  borderRadius: 'var(--radius)',
                  marginBottom: '1.5rem',
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={confirmProductionRisk}
                    onChange={(e) => setConfirmProductionRisk(e.target.checked)}
                    style={{ width: '1.25rem', height: '1.25rem' }}
                  />
                  <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--gray-900)' }}>
                    I acknowledge this is a PRODUCTION / STAGING target and confirm authorization to test.
                  </span>
                </label>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
              <button
                type="button"
                className="btn btn-success btn-lg"
                onClick={handleLaunch}
                disabled={
                  !preview.canStart ||
                  launchMutation.isPending ||
                  (isProduction && !confirmProductionRisk)
                }
              >
                {launchMutation.isPending ? <Spinner size="sm" /> : '🚀 Launch Test Run'}
              </button>
            </div>
          </CardBody>
        </Card>
      )}
      {/* Create / Edit Custom Profile Modal */}
      <Modal
        isOpen={profileModalMode !== null}
        onClose={() => setProfileModalMode(null)}
        title={profileModalMode === 'edit' ? 'Edit Custom Profile' : 'Save Current Settings as Custom Profile'}
      >
        {profileError && (
          <Alert variant="danger" title="Profile Error">
            {profileError}
          </Alert>
        )}
        <div className="form-group">
          <label htmlFor="custom-profile-name" className="form-label">
            Profile Name
          </label>
          <input
            id="custom-profile-name"
            type="text"
            className="form-input"
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder="e.g. Checkout API Smoke"
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="custom-profile-desc" className="form-label">
            Description (optional)
          </label>
          <input
            id="custom-profile-desc"
            type="text"
            className="form-input"
            value={profileDescription}
            onChange={(e) => setProfileDescription(e.target.value)}
            placeholder="e.g. 3 req/s for 45s with 2 VUs"
          />
        </div>
        <div
          style={{
            padding: '0.75rem',
            background: 'var(--gray-50)',
            borderRadius: 'var(--radius)',
            fontSize: '0.85rem',
            marginBottom: '1.25rem',
            color: 'var(--gray-700)',
          }}
        >
          Configuration to save: <code>{ratePerSecond} req/s</code> • <code>{durationSeconds}s</code> •{' '}
          <code>{maxVUs} VUs</code> • <code>HTTP {expectedStatus}</code>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setProfileModalMode(null)}
            disabled={createProfileMutation.isPending || updateProfileMutation.isPending}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              !profileName.trim() || createProfileMutation.isPending || updateProfileMutation.isPending
            }
            onClick={() => {
              if (profileModalMode === 'edit') {
                updateProfileMutation.mutate();
              } else {
                createProfileMutation.mutate();
              }
            }}
          >
            {createProfileMutation.isPending || updateProfileMutation.isPending
              ? 'Saving...'
              : profileModalMode === 'edit'
              ? 'Update Profile'
              : 'Save Profile'}
          </button>
        </div>
      </Modal>

      {/* Delete Custom Profile Modal */}
      <Modal
        isOpen={showDeleteProfileModal}
        onClose={() => setShowDeleteProfileModal(false)}
        title="Delete Custom Profile"
      >
        {profileError && (
          <Alert variant="danger" title="Delete Failed">
            {profileError}
          </Alert>
        )}
        <p style={{ margin: '0 0 1.25rem 0', color: 'var(--gray-700)' }}>
          Are you sure you want to delete custom profile <strong>{selectedProfile?.name}</strong>? Profiles referenced by
          existing test runs cannot be deleted.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setShowDeleteProfileModal(false)}
            disabled={deleteProfileMutation.isPending}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => deleteProfileMutation.mutate()}
            disabled={deleteProfileMutation.isPending}
          >
            {deleteProfileMutation.isPending ? 'Deleting...' : 'Delete Profile'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
