import React from 'react';

export interface AlertProps {
  variant?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  style?: React.CSSProperties;
}

export function Alert({
  variant = 'info',
  title,
  children,
  action,
  style,
}: AlertProps): React.ReactElement {
  return (
    <div className={`alert alert-${variant}`} style={style}>
      <div style={{ flex: 1 }}>
        {title && <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>{title}</div>}
        <div>{children}</div>
      </div>
      {action && <div style={{ marginLeft: '1rem' }}>{action}</div>}
    </div>
  );
}
