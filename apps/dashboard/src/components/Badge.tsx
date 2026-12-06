import React from 'react';
import { cn } from '../lib/utils.js';

export type BadgeVariant =
  | 'verified'
  | 'unverified'
  | 'pending'
  | 'failed'
  | 'expired'
  | 'running'
  | 'completed'
  | 'pass'
  | 'fail'
  | 'aborted'
  | 'error'
  | 'default';

export interface BadgeProps {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
  pulse?: boolean;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  completed: 'bg-slate-100 text-slate-700 border-slate-200',
  running: 'bg-blue-50 text-blue-700 border-blue-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  unverified: 'bg-slate-100 text-slate-600 border-slate-200',
  expired: 'bg-amber-50 text-amber-800 border-amber-200',
  aborted: 'bg-orange-50 text-orange-700 border-orange-200',
  failed: 'bg-red-50 text-red-700 border-red-200',
  fail: 'bg-red-50 text-red-700 border-red-200',
  error: 'bg-red-50 text-red-700 border-red-200',
  default: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function Badge({
  variant = 'default',
  children,
  className = '',
  pulse = false,
}: BadgeProps): React.ReactElement {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold leading-tight whitespace-nowrap',
        VARIANT_CLASSES[variant],
        className
      )}
    >
      {pulse && <span className="pulse-dot h-1.5 w-1.5" aria-hidden="true" />}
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
      return (
        <Badge variant="running" pulse>
          Running
        </Badge>
      );
    case 'starting':
      return (
        <Badge variant="running" pulse>
          Starting
        </Badge>
      );
    case 'stopping':
      return (
        <Badge variant="aborted" pulse>
          Stopping
        </Badge>
      );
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
    return (
      <span className="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
        PROD
      </span>
    );
  }
  if (e === 'staging') {
    return (
      <span className="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
        STAGING
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
      DEV
    </span>
  );
}
