import React from 'react';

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
    <div className={`card ${className}`.trim()} style={style}>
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
  return <div className={`card-header ${className}`.trim()} style={style}>{children}</div>;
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
  return <h2 className={`card-title ${className}`.trim()} style={style}>{children}</h2>;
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
  return <div className={`card-body ${className}`.trim()} style={style}>{children}</div>;
}

export interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  variant?: 'default' | 'danger' | 'success' | 'warning';
}

export function MetricCard({ label, value, sub, variant }: MetricCardProps): React.ReactElement {
  let valueColor: string | undefined;
  if (variant === 'danger') valueColor = 'var(--danger)';
  if (variant === 'success') valueColor = 'var(--success)';
  if (variant === 'warning') valueColor = 'var(--warning)';

  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </div>
      {sub && <div className="metric-sub">{sub}</div>}
    </div>
  );
}
