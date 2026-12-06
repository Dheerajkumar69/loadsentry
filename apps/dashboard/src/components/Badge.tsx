import React from 'react';

export interface BadgeProps {
  variant?: 'verified' | 'unverified' | 'pending' | 'failed' | 'expired' | 'running' | 'completed' | 'pass' | 'fail' | 'aborted' | 'error' | 'default';
  children: React.ReactNode;
  className?: string;
  pulse?: boolean;
}

export function Badge({ variant = 'default', children, className = '', pulse = false }: BadgeProps): React.ReactElement {
  const variantClass = `badge-${variant}`;
  return (
    <span className={`badge ${variantClass} ${className}`.trim()}>
      {pulse && <span className="pulse-dot" style={{ width: 6, height: 6, marginRight: 2 }} />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }): React.ReactElement {
  const s = status.toLowerCase();
  switch (s) {
    case 'verified':
      return <Badge variant="verified">Verified</Badge>;
    case 'unverified':
      return <Badge variant="unverified">Unverified</Badge>;
    case 'pending':
      return <Badge variant="pending">Pending</Badge>;
    case 'failed':
      return <Badge variant="failed">Failed</Badge>;
    case 'expired':
      return <Badge variant="expired">Expired</Badge>;
    default:
      return <Badge variant="default">{status}</Badge>;
  }
}

export function RunStateBadge({ state }: { state: string }): React.ReactElement {
  const s = state.toLowerCase();
  switch (s) {
    case 'running':
      return <Badge variant="running" pulse>Running</Badge>;
    case 'starting':
      return <Badge variant="running" pulse>Starting</Badge>;
    case 'stopping':
      return <Badge variant="aborted" pulse>Stopping</Badge>;
    case 'completed':
      return <Badge variant="completed">Completed</Badge>;
    case 'aborted':
      return <Badge variant="aborted">Aborted</Badge>;
    case 'failed':
      return <Badge variant="failed">Failed</Badge>;
    case 'interrupted':
      return <Badge variant="failed">Interrupted</Badge>;
    case 'queued':
      return <Badge variant="pending">Queued</Badge>;
    case 'validated':
    case 'draft':
      return <Badge variant="default">{state}</Badge>;
    default:
      return <Badge variant="default">{state}</Badge>;
  }
}

export function OutcomeBadge({ outcome }: { outcome: string | null | undefined }): React.ReactElement {
  if (!outcome) return <Badge variant="default">N/A</Badge>;
  const o = outcome.toLowerCase();
  switch (o) {
    case 'pass':
      return <Badge variant="pass">PASS</Badge>;
    case 'fail':
      return <Badge variant="fail">FAIL</Badge>;
    case 'aborted':
      return <Badge variant="aborted">ABORTED</Badge>;
    case 'error':
      return <Badge variant="error">ERROR</Badge>;
    case 'inconclusive':
      return <Badge variant="pending">INCONCLUSIVE</Badge>;
    default:
      return <Badge variant="default">{outcome.toUpperCase()}</Badge>;
  }
}

export function EnvironmentBadge({ env }: { env: string }): React.ReactElement {
  const e = env.toLowerCase();
  if (e === 'production') {
    return <span className="badge" style={{ backgroundColor: '#fef2f2', color: '#991b1b', border: '1px solid rgba(220, 38, 38, 0.2)' }}>PROD</span>;
  }
  if (e === 'staging') {
    return <span className="badge" style={{ backgroundColor: '#eff6ff', color: '#1e40af', border: '1px solid rgba(37, 99, 235, 0.2)' }}>STAGING</span>;
  }
  return <span className="badge" style={{ backgroundColor: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' }}>DEV</span>;
}
