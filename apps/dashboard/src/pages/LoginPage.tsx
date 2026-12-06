import React, { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Eye, EyeOff, ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { LoadSentryMark } from '../components/Logo.js';
import { DotPattern } from '@/components/ui/dot-pattern';
import { BorderBeamCard, BorderBeamCardContent } from '@/components/ui/border-beam-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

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
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isSubmitting = isLoggingIn || isSettingUp;
  const currentError = localError || loginError?.message || setupError?.message;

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
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-white">
        <Spinner size="lg" label="Checking system status..." />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#0b1120] px-4 py-10 sm:px-6">
      <DotPattern
        className={cn(
          'text-slate-500/30',
          '[mask-image:radial-gradient(560px_circle_at_center,white,transparent)]'
        )}
      />

      <div className="relative z-10 w-full max-w-[430px]">
        <BorderBeamCard
          beamSize="md"
          colorVariant="ocean"
          duration={8}
          cardClassName="border-slate-200/90 bg-white shadow-2xl"
        >
          <BorderBeamCardContent className="p-7 sm:p-8">
            <div className="mb-6 flex flex-col items-center text-center">
              <LoadSentryMark size={44} className="mb-3.5 shadow-sm" />
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                {setupRequired ? 'Initialize LoadSentry' : 'Sign in to LoadSentry'}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                {setupRequired
                  ? 'First-run bootstrap: create the initial administrator account.'
                  : 'Website load testing & resilience console'}
              </p>
            </div>

            {setupRequired && (
              <Alert variant="info" className="mb-5">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                  <span>
                    <strong>Setup Required:</strong> No administrator is configured yet.
                  </span>
                </div>
              </Alert>
            )}

            {currentError && (
              <Alert variant="danger" className="mb-5">
                {currentError}
              </Alert>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-sm font-medium text-slate-700">
                  Email Address
                </Label>
                <Input
                  id="email"
                  type="email"
                  size="lg"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  required
                  autoFocus
                  autoComplete="username"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-sm font-medium text-slate-700">
                  Password
                </Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    size="lg"
                    className="pr-10"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={setupRequired ? 'Minimum 12 characters' : 'Enter your password'}
                    required
                    autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {setupRequired && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmPassword" className="text-sm font-medium text-slate-700">
                      Confirm Password
                    </Label>
                    <Input
                      id="confirmPassword"
                      type={showPassword ? 'text' : 'password'}
                      size="lg"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      required
                      autoComplete="new-password"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="setupToken" className="text-sm font-medium text-slate-700">
                      Setup Token <span className="font-normal text-slate-400">(Optional)</span>
                    </Label>
                    <Input
                      id="setupToken"
                      type="text"
                      size="lg"
                      className="font-mono text-xs"
                      value={setupToken}
                      onChange={(e) => setSetupToken(e.target.value)}
                      placeholder="One-time bootstrap token"
                      autoComplete="off"
                    />
                    <p className="text-xs text-slate-500">
                      Provided via <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">SETUP_SECRET</code> when configured.
                    </p>
                  </div>
                </>
              )}

              <Button
                type="submit"
                size="xl"
                disabled={isSubmitting}
                className="mt-2 w-full bg-blue-600 text-white hover:bg-blue-700 border-blue-600"
              >
                {isSubmitting ? (
                  <Spinner size="sm" label={setupRequired ? 'Creating account...' : 'Signing in...'} />
                ) : (
                  <>
                    <span>{setupRequired ? 'Complete Administrator Setup' : 'Sign In to Dashboard'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </form>

            {!setupRequired && (
              <p className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                Accounts are provisioned by your workspace administrator.
              </p>
            )}
          </BorderBeamCardContent>
        </BorderBeamCard>

        <p className="mt-5 text-center text-xs text-slate-400">
          Verified targets only &middot; Safety-gated k6 execution
        </p>
      </div>
    </div>
  );
}
