import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createApiKey,
  createUser,
  createWebhook,
  deleteWebhook,
  listApiKeys,
  listUsers,
  listWebhooks,
  revokeApiKey,
  testWebhook,
  updateUser,
} from '../api/admin.js';
import { Card, CardBody, CardHeader, CardTitle } from './Card.js';
import { Alert } from './Alert.js';
import { Badge } from './Badge.js';
import { Spinner } from './Spinner.js';

export function AdminManagementCards(): React.ReactElement {
  const queryClient = useQueryClient();

  // Webhooks state
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<'json' | 'slack' | 'discord'>('json');
  const [whUrl, setWhUrl] = useState('');
  const [whSecret, setWhSecret] = useState('');
  const [whMsg, setWhMsg] = useState<string | null>(null);

  // API Keys state
  const [keyName, setKeyName] = useState('');
  const [keyRole, setKeyRole] = useState<'viewer' | 'operator' | 'admin'>('operator');
  const [newToken, setNewToken] = useState<string | null>(null);

  // Users state
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [userRole, setUserRole] = useState<'viewer' | 'operator' | 'admin'>('operator');
  const [userMsg, setUserMsg] = useState<string | null>(null);

  const webhooksQuery = useQuery({ queryKey: ['webhooks'], queryFn: listWebhooks });
  const apiKeysQuery = useQuery({ queryKey: ['api-keys'], queryFn: listApiKeys });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: listUsers });

  const createWebhookMut = useMutation({
    mutationFn: () =>
      createWebhook({
        name: whName,
        provider: whProvider,
        url: whUrl,
        ...(whSecret.trim() ? { secret: whSecret.trim() } : {}),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      setWhName('');
      setWhUrl('');
      setWhSecret('');
      setWhMsg('Webhook added.');
    },
    onError: (err: Error) => setWhMsg(err.message),
  });

  const testWebhookMut = useMutation({
    mutationFn: testWebhook,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      setWhMsg(res.error ? `Test delivery error: ${res.error}` : `Test delivered (HTTP ${res.statusCode})`);
    },
  });

  const deleteWebhookMut = useMutation({
    mutationFn: deleteWebhook,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['webhooks'] }),
  });

  const createKeyMut = useMutation({
    mutationFn: () => createApiKey({ name: keyName, role: keyRole }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['api-keys'] });
      setKeyName('');
      setNewToken(res.token);
    },
  });

  const revokeKeyMut = useMutation({
    mutationFn: revokeApiKey,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['api-keys'] }),
  });

  const createUserMut = useMutation({
    mutationFn: () => createUser({ email: userEmail, password: userPassword, role: userRole }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setUserEmail('');
      setUserPassword('');
      setUserMsg('User created.');
    },
    onError: (err: Error) => setUserMsg(err.message),
  });

  const updateUserMut = useMutation({
    mutationFn: ({ id, role, disabled }: { id: string; role?: 'admin' | 'operator' | 'viewer'; disabled?: boolean }) =>
      updateUser(id, { ...(role ? { role } : {}), ...(disabled !== undefined ? { disabled } : {}) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users'] }),
  });

  const webhooks = webhooksQuery.data ?? [];
  const apiKeys = apiKeysQuery.data ?? [];
  const users = usersQuery.data ?? [];

  return (
    <>
      {/* Webhooks Card */}
      <Card style={{ marginTop: '1.5rem' }}>
        <CardHeader>
          <CardTitle>🔔 Alerting & Webhooks</CardTitle>
        </CardHeader>
        <CardBody>
          {whMsg && (
            <Alert variant="info" style={{ marginBottom: '1rem' }}>
              {whMsg}
            </Alert>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createWebhookMut.mutate();
            }}
            className="grid grid-4"
            style={{ gap: '0.75rem', alignItems: 'end', marginBottom: '1rem' }}
          >
            <div>
              <label className="form-label">Name</label>
              <input
                type="text"
                className="form-input"
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="Ops Slack"
                required
              />
            </div>
            <div>
              <label className="form-label">Provider</label>
              <select
                className="form-select"
                value={whProvider}
                onChange={(e) => setWhProvider(e.target.value as typeof whProvider)}
              >
                <option value="json">Signed JSON</option>
                <option value="slack">Slack</option>
                <option value="discord">Discord</option>
              </select>
            </div>
            <div>
              <label className="form-label">Webhook URL</label>
              <input
                type="url"
                className="form-input"
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://hooks.slack.com/..."
                required
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={createWebhookMut.isPending}>
                {createWebhookMut.isPending ? <Spinner size="sm" /> : '+ Add Webhook'}
              </button>
            </div>
          </form>

          {webhooks.length > 0 && (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Provider</th>
                    <th>Last Delivery</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {webhooks.map((w) => (
                    <tr key={w.id}>
                      <td>{w.name}</td>
                      <td>
                        <Badge variant="default">{w.provider}</Badge>
                      </td>
                      <td style={{ fontSize: '0.8rem' }}>
                        {w.lastStatusCode ? `HTTP ${w.lastStatusCode}` : w.lastError ?? 'Never'}
                      </td>
                      <td style={{ display: 'flex', gap: '0.4rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => testWebhookMut.mutate(w.id)}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => deleteWebhookMut.mutate(w.id)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* CI/CD API Keys Card */}
      <Card style={{ marginTop: '1.5rem' }}>
        <CardHeader>
          <CardTitle>🔑 CI/CD API Keys</CardTitle>
        </CardHeader>
        <CardBody>
          {newToken && (
            <Alert variant="success" style={{ marginBottom: '1rem' }}>
              <div>
                <strong>API Key Created (copy now — shown once):</strong>
              </div>
              <code style={{ display: 'block', marginTop: '0.4rem', wordBreak: 'break-all' }}>
                {newToken}
              </code>
            </Alert>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createKeyMut.mutate();
            }}
            className="grid grid-3"
            style={{ gap: '0.75rem', alignItems: 'end', marginBottom: '1rem' }}
          >
            <div>
              <label className="form-label">Key Name</label>
              <input
                type="text"
                className="form-input"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="GitHub Actions Smoke"
                required
              />
            </div>
            <div>
              <label className="form-label">Role</label>
              <select
                className="form-select"
                value={keyRole}
                onChange={(e) => setKeyRole(e.target.value as typeof keyRole)}
              >
                <option value="operator">Operator (launch runs)</option>
                <option value="viewer">Viewer (read-only)</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={createKeyMut.isPending}>
                + Generate API Key
              </button>
            </div>
          </form>

          {apiKeys.length > 0 && (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Prefix</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {apiKeys.map((k) => (
                    <tr key={k.id}>
                      <td>{k.name}</td>
                      <td>
                        <code>{k.keyPrefix}...</code>
                      </td>
                      <td>
                        <Badge variant="default">{k.role}</Badge>
                      </td>
                      <td>
                        <Badge variant={k.revokedAt ? 'error' : 'verified'}>
                          {k.revokedAt ? 'Revoked' : 'Active'}
                        </Badge>
                      </td>
                      <td>
                        {!k.revokedAt && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => revokeKeyMut.mutate(k.id)}
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Multi-User RBAC Card */}
      <Card style={{ marginTop: '1.5rem' }}>
        <CardHeader>
          <CardTitle>👥 User Management (RBAC)</CardTitle>
        </CardHeader>
        <CardBody>
          {userMsg && (
            <Alert variant="info" style={{ marginBottom: '1rem' }}>
              {userMsg}
            </Alert>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createUserMut.mutate();
            }}
            className="grid grid-4"
            style={{ gap: '0.75rem', alignItems: 'end', marginBottom: '1rem' }}
          >
            <div>
              <label className="form-label">Email</label>
              <input
                type="email"
                className="form-input"
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
                placeholder="operator@example.com"
                required
              />
            </div>
            <div>
              <label className="form-label">Password (min 12 chars)</label>
              <input
                type="password"
                className="form-input"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
                minLength={12}
                required
              />
            </div>
            <div>
              <label className="form-label">Role</label>
              <select
                className="form-select"
                value={userRole}
                onChange={(e) => setUserRole(e.target.value as typeof userRole)}
              >
                <option value="operator">Operator</option>
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={createUserMut.isPending}>
                + Add User
              </button>
            </div>
          </form>

          {users.length > 0 && (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.email}</td>
                      <td>
                        <select
                          className="form-select"
                          style={{ width: 'auto', padding: '0.25rem 0.5rem' }}
                          value={u.role}
                          onChange={(e) =>
                            updateUserMut.mutate({
                              id: u.id,
                              role: e.target.value as 'admin' | 'operator' | 'viewer',
                            })
                          }
                        >
                          <option value="admin">admin</option>
                          <option value="operator">operator</option>
                          <option value="viewer">viewer</option>
                        </select>
                      </td>
                      <td>
                        <Badge variant={u.disabledAt ? 'error' : 'verified'}>
                          {u.disabledAt ? 'Disabled' : 'Active'}
                        </Badge>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            updateUserMut.mutate({ id: u.id, disabled: !u.disabledAt })
                          }
                        >
                          {u.disabledAt ? 'Enable' : 'Disable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </>
  );
}
