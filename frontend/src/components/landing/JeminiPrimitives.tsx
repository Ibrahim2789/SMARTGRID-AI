import React, { useId } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';

interface FlowerMarkProps {
  className?: string;
  color?: string;
}

/**
 * 6-petal Jemini flower/spark mark recreated cleanly as vector geometry.
 */
export const FlowerMark: React.FC<FlowerMarkProps> = ({
  className = 'w-4 h-4',
  color = 'currentColor'
}) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    <g fill={color}>
      <rect x="12" y="2" width="8" height="28" rx="4" />
      <rect x="12" y="2" width="8" height="28" rx="4" transform="rotate(60 16 16)" />
      <rect x="12" y="2" width="8" height="28" rx="4" transform="rotate(120 16 16)" />
    </g>
  </svg>
);

interface RollingNavTextProps {
  label: string;
  className?: string;
}

/**
 * Vertical triple-stack rolling hover text matching Jemini's navigation & button hover mechanics.
 */
export const RollingNavText: React.FC<RollingNavTextProps> = ({ label, className = '' }) => (
  <span
    className={`relative inline-block overflow-hidden h-[22px] leading-[22px] align-middle ${className}`}
  >
    <span className="flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-1/3">
      <span className="block h-[22px] whitespace-nowrap">{label}</span>
      <span className="block h-[22px] whitespace-nowrap" aria-hidden="true">
        {label}
      </span>
      <span className="block h-[22px] whitespace-nowrap" aria-hidden="true">
        {label}
      </span>
    </span>
  </span>
);

export type JeminiButtonTone = 'orange' | 'white' | 'navy' | 'cream' | 'violet' | 'cyan';

interface JeminiActionPillProps {
  label: string;
  onClick: () => void;
  tone?: JeminiButtonTone;
  variant?: 'outline' | 'filled';
  size?: 'md' | 'lg';
  className?: string;
}

const ACTION_TONE_STYLES: Record<
  JeminiButtonTone,
  {
    outlineIdle: string;
    outlineHoverText: string;
    outlineFill: string;
    filledIdle: string;
    filledHoverText: string;
    filledHoverCurtain: string;
  }
> = {
  orange: {
    outlineIdle: 'border-[#ff4a22] text-[#ff4a22] bg-transparent',
    outlineHoverText: 'group-hover:text-[#f9f0e5]',
    outlineFill: 'bg-[#ff4a22]',
    filledIdle: 'border-[#ff4a22] bg-[#ff4a22] text-[#f9f0e5]',
    filledHoverText: 'group-hover:text-[#f9f0e5]',
    filledHoverCurtain: 'bg-[#062b42]'
  },
  white: {
    outlineIdle: 'border-white text-white bg-transparent',
    outlineHoverText: 'group-hover:text-[#062b42]',
    outlineFill: 'bg-white',
    filledIdle: 'border-white bg-white text-[#062b42]',
    filledHoverText: 'group-hover:text-[#062b42]',
    filledHoverCurtain: 'bg-[#c9fcff]'
  },
  navy: {
    outlineIdle: 'border-[#062b42] text-[#062b42] bg-transparent',
    outlineHoverText: 'group-hover:text-[#f9f0e5]',
    outlineFill: 'bg-[#062b42]',
    filledIdle: 'border-[#062b42] bg-[#062b42] text-[#f9f0e5]',
    filledHoverText: 'group-hover:text-[#f9f0e5]',
    filledHoverCurtain: 'bg-[#ff4a22]'
  },
  cream: {
    outlineIdle: 'border-[#f9f0e5] text-[#f9f0e5] bg-transparent',
    outlineHoverText: 'group-hover:text-[#ff4a22]',
    outlineFill: 'bg-[#f9f0e5]',
    filledIdle: 'border-[#f9f0e5] bg-[#f9f0e5] text-[#ff4a22]',
    filledHoverText: 'group-hover:text-[#f9f0e5]',
    filledHoverCurtain: 'bg-[#062b42]'
  },
  violet: {
    outlineIdle: 'border-[#5300ff] text-[#5300ff] bg-transparent',
    outlineHoverText: 'group-hover:text-[#c9fcff]',
    outlineFill: 'bg-[#5300ff]',
    filledIdle: 'border-[#5300ff] bg-[#5300ff] text-[#f9f0e5]',
    filledHoverText: 'group-hover:text-[#062b42]',
    filledHoverCurtain: 'bg-[#c9fcff]'
  },
  cyan: {
    outlineIdle: 'border-[#c9fcff] text-[#c9fcff] bg-transparent',
    outlineHoverText: 'group-hover:text-[#062b42]',
    outlineFill: 'bg-[#c9fcff]',
    filledIdle: 'border-[#c9fcff] bg-[#c9fcff] text-[#062b42]',
    filledHoverText: 'group-hover:text-[#062b42]',
    filledHoverCurtain: 'bg-white'
  }
};

/**
 * Signature Jemini two-part capsule button with rising color curtain fill,
 * rolling label text, arrow micro-shift, and 6-petal flower spin.
 */
export const JeminiActionPill: React.FC<JeminiActionPillProps> = ({
  label,
  onClick,
  tone = 'orange',
  variant = 'outline',
  size = 'md',
  className = ''
}) => {
  const shouldReduceMotion = useReducedMotion();
  const palette = ACTION_TONE_STYLES[tone];

  const heightCls = size === 'lg' ? 'h-[50px] px-7 text-[16px]' : 'h-[44px] px-6 text-[15px]';
  const iconCls = size === 'lg' ? 'h-[50px] px-4' : 'h-[44px] px-3.5';

  const baseCls =
    variant === 'filled'
      ? `${palette.filledIdle} ${palette.filledHoverText}`
      : `${palette.outlineIdle} ${palette.outlineHoverText}`;
  const curtainCls = variant === 'filled' ? palette.filledHoverCurtain : palette.outlineFill;

  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
      transition={{ duration: 0.14 }}
      className={`group inline-flex items-center gap-1.5 cursor-pointer select-none focus:outline-none ${className}`}
    >
      <span
        className={`relative overflow-hidden inline-flex items-center justify-center rounded-full border sg-jm-sans font-normal tracking-[-0.02em] whitespace-nowrap transition-colors duration-300 ${heightCls} ${baseCls}`}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full translate-y-[102%] group-hover:translate-y-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${curtainCls}`}
        />
        <span className="relative z-10">
          <RollingNavText label={label} />
        </span>
      </span>

      <span
        className={`relative overflow-hidden inline-flex items-center justify-center gap-1.5 rounded-full border transition-colors duration-300 ${iconCls} ${baseCls}`}
        aria-hidden="true"
      >
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full translate-y-[102%] group-hover:translate-y-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${curtainCls}`}
        />
        <ArrowUpRight className="relative z-10 w-4 h-4 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        <FlowerMark className="relative z-10 w-3.5 h-3.5 opacity-90 group-hover:opacity-65 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-180" />
      </span>
    </motion.button>
  );
};

interface JeminiFilledButtonProps {
  label: string;
  onClick: () => void;
  tone?: 'orange' | 'navy' | 'cream' | 'violet' | 'cyan' | 'white';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SOLID_BUTTON_STYLES: Record<
  NonNullable<JeminiFilledButtonProps['tone']>,
  { base: string; hoverCurtain: string; hoverText: string }
> = {
  orange: {
    base: 'bg-[#ff4a22] text-[#f9f0e5] border-[#ff4a22]',
    hoverCurtain: 'bg-[#062b42]',
    hoverText: 'group-hover:text-[#f9f0e5] group-hover:border-[#062b42]'
  },
  navy: {
    base: 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]',
    hoverCurtain: 'bg-[#5300ff]',
    hoverText: 'group-hover:text-[#c9fcff] group-hover:border-[#5300ff]'
  },
  cream: {
    base: 'bg-[#f9f0e5] text-[#ff4a22] border-[#f9f0e5]',
    hoverCurtain: 'bg-[#062b42]',
    hoverText: 'group-hover:text-[#f9f0e5] group-hover:border-[#062b42]'
  },
  violet: {
    base: 'bg-[#5300ff] text-[#f9f0e5] border-[#5300ff]',
    hoverCurtain: 'bg-[#ff4a22]',
    hoverText: 'group-hover:text-[#f9f0e5] group-hover:border-[#ff4a22]'
  },
  cyan: {
    base: 'bg-[#c9fcff] text-[#062b42] border-[#c9fcff]',
    hoverCurtain: 'bg-white',
    hoverText: 'group-hover:text-[#062b42] group-hover:border-white'
  },
  white: {
    base: 'bg-white text-[#ff4a22] border-white',
    hoverCurtain: 'bg-[#ff4a22]',
    hoverText: 'group-hover:text-[#f9f0e5] group-hover:border-[#ff4a22]'
  }
};

/**
 * Single solid color-filled pill button with rising curtain hover fill and rolling label.
 */
export const JeminiFilledButton: React.FC<JeminiFilledButtonProps> = ({
  label,
  onClick,
  tone = 'orange',
  size = 'md',
  className = ''
}) => {
  const shouldReduceMotion = useReducedMotion();
  const s = SOLID_BUTTON_STYLES[tone];
  const sizeCls =
    size === 'sm'
      ? 'h-[42px] px-5 text-[15px]'
      : size === 'lg'
      ? 'h-[50px] px-7 text-[16px]'
      : 'h-[44px] px-6 text-[15px]';

  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
      transition={{ duration: 0.14 }}
      className={`group relative overflow-hidden inline-flex items-center justify-center rounded-full border sg-jm-sans font-normal tracking-[-0.02em] whitespace-nowrap cursor-pointer select-none focus:outline-none transition-colors duration-300 ${sizeCls} ${s.base} ${s.hoverText} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-0 rounded-full translate-y-[102%] group-hover:translate-y-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${s.hoverCurtain}`}
      />
      <span className="relative z-10">
        <RollingNavText label={label} />
      </span>
    </motion.button>
  );
};

interface FlowerClipPhotoProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * 6-petal flower scalloped mask image used inside Jemini's split showcase & typography cutouts.
 */
export const FlowerClipPhoto: React.FC<FlowerClipPhotoProps> = ({
  src,
  alt,
  className = 'w-44 h-44'
}) => {
  const clipId = useId().replace(/:/g, '');

  return (
    <div className={`relative select-none ${className}`}>
      <svg viewBox="0 0 200 200" className="w-full h-full block" role="img" aria-label={alt}>
        <defs>
          <clipPath id={`flower-clip-${clipId}`}>
            <circle cx="100" cy="48" r="46" />
            <circle cx="145" cy="74" r="46" />
            <circle cx="145" cy="126" r="46" />
            <circle cx="100" cy="152" r="46" />
            <circle cx="55" cy="126" r="46" />
            <circle cx="55" cy="74" r="46" />
            <circle cx="100" cy="100" r="50" />
          </clipPath>
        </defs>
        <image
          href={src}
          x="0"
          y="0"
          width="200"
          height="200"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#flower-clip-${clipId})`}
        />
      </svg>
    </div>
  );
};
