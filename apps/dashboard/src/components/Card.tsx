import React from 'react';
import { cn } from '../lib/utils.js';

export function Card({
  children,
  className = '',
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <div
      className={cn('rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden', className)}
      style={style}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  children,
  className = '',
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5',
        className
      )}
      style={style}
    >
      {children}
    </div>
  );
}

export function CardTitle({
  children,
  className = '',
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <h2 className={cn('m-0 text-[15px] font-semibold tracking-tight text-slate-900', className)} style={style}>
      {children}
    </h2>
  );
}

export function CardBody({
  children,
  className = '',
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <div className={cn('p-5', className)} style={style}>
      {children}
    </div>
  );
}

export interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  variant?: 'default' | 'danger' | 'success' | 'warning';
}

export function MetricCard({ label, value, sub, variant = 'default' }: MetricCardProps): React.ReactElement {
  const valueTone =
    variant === 'danger'
      ? 'text-red-600'
      : variant === 'success'
        ? 'text-emerald-600'
        : variant === 'warning'
          ? 'text-amber-600'
          : 'text-slate-900';

  const topAccent =
    variant === 'danger'
      ? 'border-t-2 border-t-red-500'
      : variant === 'success'
        ? 'border-t-2 border-t-emerald-500'
        : variant === 'warning'
          ? 'border-t-2 border-t-amber-500'
          : '';

  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]',
        topAccent
      )}
    >
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={cn('text-2xl font-bold tracking-tight tabular-nums leading-tight', valueTone)}>
        {value}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}
