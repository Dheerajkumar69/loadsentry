import React from 'react';

export function Spinner({
  size = 'md',
  label,
  center = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  center?: boolean;
}): React.ReactElement {
  const sizePx = size === 'sm' ? '1rem' : size === 'lg' ? '2.5rem' : '1.5rem';
  const borderWidth = size === 'sm' ? '2px' : size === 'lg' ? '3px' : '2px';

  const spinnerEl = (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.75rem',
      }}
    >
      <div
        className="spinner"
        style={{
          width: sizePx,
          height: sizePx,
          borderWidth,
        }}
      />
      {label && <span style={{ color: 'var(--gray-600)', fontSize: '0.9rem' }}>{label}</span>}
    </div>
  );

  if (center) {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          padding: '3rem',
          width: '100%',
        }}
      >
        {spinnerEl}
      </div>
    );
  }

  return spinnerEl;
}
