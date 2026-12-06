import React from 'react';

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: string;
}

export function EmptyState({
  title,
  description,
  action,
  icon = '🎯',
}: EmptyStateProps): React.ReactElement {
  return (
    <div
      style={{
        textAlign: 'center',
        padding: '3.5rem 2rem',
        background: '#ffffff',
        borderRadius: 'var(--radius-lg)',
        border: '1px dashed var(--gray-300)',
        margin: '1.5rem 0',
      }}
    >
      <div style={{ fontSize: '3rem', marginBottom: '1rem', lineHeight: 1 }}>{icon}</div>
      <h3 style={{ fontSize: '1.25rem', marginBottom: '0.5rem', color: 'var(--gray-900)' }}>
        {title}
      </h3>
      <p
        style={{
          color: 'var(--gray-500)',
          maxWidth: '450px',
          margin: '0 auto 1.5rem auto',
          fontSize: '0.925rem',
        }}
      >
        {description}
      </p>
      {action && <div>{action}</div>}
    </div>
  );
}
