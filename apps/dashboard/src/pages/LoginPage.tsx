import React, { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAuth } from '../hooks/useAuth.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';

export function LoginPage(): React.ReactElement {
  const navigate = useNavigate();
  const {
    setupRequired,
    isStatusLoading,
    login,
    isLoggingIn,
    loginError,
    setup,
    isSettingUp,
    setupError,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const isSubmitting = isLoggingIn || isSettingUp;
  const currentError = localError || (loginError?.message || setupError?.message);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!email || !password) {
      setLocalError('Please enter both email and password.');
      return;
    }

    if (setupRequired) {
      if (password.length < 12) {
        setLocalError('Password must be at least 12 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }

      try {
        await setup({
          email,
          password,
          ...(setupToken.trim() ? { setupToken: setupToken.trim() } : {}),
        });
        navigate({ to: '/overview' });
      } catch (err: unknown) {
        setLocalError((err as Error).message || 'Failed to setup administrator account.');
      }
    } else {
      try {
        await login({ email, password });
        navigate({ to: '/overview' });
      } catch (err: unknown) {
        setLocalError((err as Error).message || 'Invalid email or password.');
      }
    }
  };

  if (isStatusLoading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--gray-50)',
        }}
      >
        <Spinner size="lg" label="Checking system status..." />
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
        padding: '1.5rem',
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: '440px',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.3)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          background: '#ffffff',
          borderRadius: '16px',
          padding: '2.5rem',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 56,
              height: 56,
              borderRadius: 14,
              background: 'linear-gradient(135deg, #2563eb, #38bdf8)',
              color: '#ffffff',
              fontSize: '1.5rem',
              fontWeight: 800,
              marginBottom: '1rem',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)',
            }}
          >
            LS
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, margin: 0, color: 'var(--gray-900)' }}>
            LoadSentry
          </h1>
          <p style={{ color: 'var(--gray-500)', fontSize: '0.9rem', marginTop: '0.4rem' }}>
            {setupRequired
              ? 'First-run bootstrap: Create initial administrator account'
              : 'Production-grade website load testing & resilience platform'}
          </p>
        </div>

        {setupRequired && (
          <div
            style={{
              padding: '0.85rem 1rem',
              background: 'var(--primary-light)',
              borderRadius: 'var(--radius)',
              marginBottom: '1.5rem',
              border: '1px solid rgba(37, 99, 235, 0.2)',
              fontSize: '0.85rem',
              color: 'var(--primary-text)',
            }}
          >
            <strong>Setup Required:</strong> No administrator is configured yet. Set your admin credentials to initialize the platform.
          </div>
        )}

        {currentError && (
          <Alert variant="danger" style={{ marginBottom: '1.5rem' }}>
            {currentError}
          </Alert>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="email">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              className="form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
              required
              autoFocus
              autoComplete="username"
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              type="password"
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired ? 'Minimum 12 characters' : 'Enter password'}
              required
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
            />
          </div>

          {setupRequired && (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor="confirmPassword">
                  Confirm Password
                </label>
                <input
                  id="confirmPassword"
                  type="password"
                  className="form-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  required
                  autoComplete="new-password"
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="setupToken">
                  Setup Token <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>(Optional)</span>
                </label>
                <input
                  id="setupToken"
                  type="text"
                  className="form-input"
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  placeholder="One-time bootstrap token if configured"
                  autoComplete="off"
                />
                <div className="form-hint">
                  Provided via <code>SETUP_SECRET</code> environment variable when configured.
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: '0.5rem' }}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <Spinner size="sm" label={setupRequired ? 'Creating account...' : 'Signing in...'} />
            ) : setupRequired ? (
              'Complete Administrator Setup'
            ) : (
              'Sign In to Dashboard'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
