import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../lib/utils.js';

export function Spinner({
  size = 'md',
  label,
  center = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  center?: boolean;
}): React.ReactElement {
  const iconSize = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5';

  const spinnerEl = (
    <div className="inline-flex items-center gap-2.5" role="status" aria-live="polite">
      <Loader2 className={cn('animate-spin text-current', iconSize)} aria-hidden="true" />
      {label && <span className="text-sm font-medium text-slate-600">{label}</span>}
    </div>
  );

  if (center) {
    return (
      <div className="flex w-full items-center justify-center p-12 text-blue-600">
        {spinnerEl}
      </div>
    );
  }

  return spinnerEl;
}
