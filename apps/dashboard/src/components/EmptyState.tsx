import React from 'react';
import { Target, Activity, CalendarClock, ScrollText } from 'lucide-react';

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: string;
}

function renderEmptyIcon(icon?: string) {
  switch (icon) {
    case '📊':
    case '⚡':
      return <Activity className="h-6 w-6 text-slate-500" />;
    case '🗓️':
      return <CalendarClock className="h-6 w-6 text-slate-500" />;
    case '📜':
      return <ScrollText className="h-6 w-6 text-slate-500" />;
    default:
      return <Target className="h-6 w-6 text-slate-500" />;
  }
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: EmptyStateProps): React.ReactElement {
  return (
    <div className="my-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
        {renderEmptyIcon(icon)}
      </div>
      <h3 className="mb-1.5 text-base font-semibold text-slate-900">{title}</h3>
      <p className="mx-auto mb-5 max-w-md text-sm text-slate-500">{description}</p>
      {action && <div>{action}</div>}
    </div>
  );
}
