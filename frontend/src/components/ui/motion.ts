import type { Transition, Variants } from 'motion/react';

export const SG_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SG_TRANSITIONS = {
  fast: { duration: 0.16, ease: SG_EASE } satisfies Transition,
  base: { duration: 0.24, ease: SG_EASE } satisfies Transition,
  panel: { duration: 0.30, ease: SG_EASE } satisfies Transition,
  springSnappy: { type: 'spring', stiffness: 420, damping: 32, mass: 0.8 } satisfies Transition,
  springGentle: { type: 'spring', stiffness: 320, damping: 30 } satisfies Transition
} as const;

export const sgFadeUpVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: SG_TRANSITIONS.base },
  exit: { opacity: 0, y: -6, transition: SG_TRANSITIONS.fast }
};

export const sgOverlayVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.18, ease: SG_EASE } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: SG_EASE } }
};

export const sgModalVariants: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: 10 },
  visible: { opacity: 1, scale: 1, y: 0, transition: SG_TRANSITIONS.springSnappy },
  exit: { opacity: 0, scale: 0.97, y: 6, transition: SG_TRANSITIONS.fast }
};

export const sgPopoverVariants: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: -4 },
  visible: { opacity: 1, scale: 1, y: 0, transition: SG_TRANSITIONS.fast },
  exit: { opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.12, ease: SG_EASE } }
};
