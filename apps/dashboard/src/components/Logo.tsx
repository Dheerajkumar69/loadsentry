import React from 'react';
import { cn } from '../lib/utils.js';

export function LoadSentryMark({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9" fill="#1e293b" />
      <rect x="0.75" y="0.75" width="34.5" height="34.5" rx="8.25" stroke="rgba(255,255,255,0.12)" strokeWidth="1.5" />
      <path
        d="M7 19.5H11.5L14.5 11.5L18.5 24.5L22 15.5L24.5 19.5H29"
        stroke="#38bdf8"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="29" cy="19.5" r="2" fill="#2563eb" stroke="#93c5fd" strokeWidth="1" />
    </svg>
  );
}
