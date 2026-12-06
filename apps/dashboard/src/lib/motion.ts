import type { Transition, Variants } from 'motion/react';

/**
 * LoadSentry semantic motion tokens.
 * Technical, precise, restrained: fast snaps for telemetry & controls,
 * smooth deceleration for drawers/dialogs, zero gratuitous bounce.
 */
export const MOTION_DURATION = {
  instant: 0.12,
  fast: 0.18,
  normal: 0.24,
  emphasized: 0.34,
} as const;

export const MOTION_EASE = {
  standard: [0.22, 1, 0.36, 1] as const,
  decelerate: [0, 0, 0.2, 1] as const,
  accelerate: [0.4, 0, 1, 1] as const,
};

export const MOTION_SPRING = {
  snappy: { type: 'spring', stiffness: 460, damping: 34, mass: 0.9 } as Transition,
  balanced: { type: 'spring', stiffness: 360, damping: 32, mass: 1 } as Transition,
} as const;

export const MODAL_BACKDROP_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: MOTION_DURATION.fast, ease: 'easeOut' } },
  exit: { opacity: 0, transition: { duration: MOTION_DURATION.instant, ease: 'easeIn' } },
};

export const MODAL_PANEL_VARIANTS: Variants = {
  hidden: { opacity: 0, scale: 0.97, y: 6 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.normal, ease: MOTION_EASE.standard },
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    y: 4,
    transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASE.accelerate },
  },
};

export const DRAWER_LEFT_VARIANTS: Variants = {
  hidden: { x: '-100%' },
  visible: {
    x: 0,
    transition: { duration: MOTION_DURATION.normal, ease: MOTION_EASE.standard },
  },
  exit: {
    x: '-100%',
    transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.accelerate },
  },
};

export const FADE_SLIDE_VARIANTS: Variants = {
  hidden: { opacity: 1, y: 4 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.standard },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASE.accelerate },
  },
};
