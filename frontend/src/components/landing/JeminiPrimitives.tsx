import React, { useId } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { motion, useReducedMotion, useTransform, MotionValue } from 'motion/react';

function interpolateClamped(val: number, input: number[], output: number[]): number {
  if (input.length === 0 || output.length === 0) return 0;
  if (val <= input[0]) return output[0];
  const last = input.length - 1;
  if (val >= input[last]) return output[last];

  for (let i = 0; i < last; i++) {
    const x0 = input[i];
    const x1 = input[i + 1];
    if (val >= x0 && val <= x1) {
      const span = x1 - x0;
      const t = span === 0 ? 0 : (val - x0) / span;
      return output[i] + (output[i + 1] - output[i]) * t;
    }
  }
  return output[last];
}

/**
 * Pure clamped MotionValue interpolator for bidirectional scroll scrubbing.
 * Uses functional useTransform so Motion evaluates every scroll tick cleanly
 * without WAAPI ScrollTimeline keyframe reset bugs on opacity or clamped endpoints.
 */
export function useScrubTransform(
  source: MotionValue<number>,
  input: number[],
  output: number[]
): MotionValue<number> {
  return useTransform(source, latest => interpolateClamped(latest, input, output));
}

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
 * Vertical triple-stack rolling hover text used on Jemini navigation links.
 */
export const RollingNavText: React.FC<RollingNavTextProps> = ({ label, className = '' }) => (
  <span
    className={`relative inline-block overflow-hidden h-[22px] leading-[22px] align-middle ${className}`}
  >
    <span className="flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-1/3 group-focus-visible:-translate-y-1/3">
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
  onClick?: () => void;
  type?: 'button' | 'submit';
  tone?: JeminiButtonTone;
  variant?: 'outline' | 'filled';
  size?: 'md' | 'lg';
  disabled?: boolean;
  fullWidth?: boolean;
  id?: string;
  className?: string;
}

const ACTION_TONE_STYLES: Record<
  JeminiButtonTone,
  {
    outlineBg: string;
    outlineRing: string;
    outlineIdleText: string;
    outlineFillLayer: string;
    outlineHoverText: string;
    outlineHoverFlower: string;
    filledBg: string;
    filledRing: string;
    filledIdleText: string;
    filledFillLayer: string;
    filledHoverText: string;
    filledHoverFlower: string;
    focusRing: string;
  }
> = {
  orange: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#ff4a22]',
    outlineIdleText: 'text-[#ff4a22]',
    outlineFillLayer: 'bg-[#ff4a22]',
    outlineHoverText: 'text-[#f9f0e5]',
    outlineHoverFlower: 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]',
    filledBg: 'bg-[#ff4a22]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#ff4a22]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#f9f0e5]',
    filledHoverFlower: 'group-hover:text-[#c9fcff] group-focus-visible:text-[#c9fcff]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  white: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#ffffff]',
    outlineIdleText: 'text-white',
    outlineFillLayer: 'bg-white',
    outlineHoverText: 'text-[#062b42]',
    outlineHoverFlower: 'group-hover:text-[#5300ff] group-focus-visible:text-[#5300ff]',
    filledBg: 'bg-white',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#ffffff]',
    filledIdleText: 'text-[#062b42]',
    filledFillLayer: 'bg-[#c9fcff]',
    filledHoverText: 'text-[#062b42]',
    filledHoverFlower: 'group-hover:text-[#5300ff] group-focus-visible:text-[#5300ff]',
    focusRing: 'focus-visible:ring-[#c9fcff]'
  },
  navy: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#062b42]',
    outlineIdleText: 'text-[#062b42]',
    outlineFillLayer: 'bg-[#062b42]',
    outlineHoverText: 'text-[#f9f0e5]',
    outlineHoverFlower: 'group-hover:text-[#c9fcff] group-focus-visible:text-[#c9fcff]',
    filledBg: 'bg-[#062b42]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#062b42]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#ff4a22]',
    filledHoverText: 'text-[#f9f0e5]',
    filledHoverFlower: 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  },
  cream: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#f9f0e5]',
    outlineIdleText: 'text-[#f9f0e5]',
    outlineFillLayer: 'bg-[#f9f0e5]',
    outlineHoverText: 'text-[#ff4a22]',
    outlineHoverFlower: 'group-hover:text-[#ff4a22] group-focus-visible:text-[#ff4a22]',
    filledBg: 'bg-[#f9f0e5]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#f9f0e5]',
    filledIdleText: 'text-[#ff4a22]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#f9f0e5]',
    filledHoverFlower: 'group-hover:text-[#c9fcff] group-focus-visible:text-[#c9fcff]',
    focusRing: 'focus-visible:ring-white'
  },
  violet: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#5300ff]',
    outlineIdleText: 'text-[#5300ff]',
    outlineFillLayer: 'bg-[#5300ff]',
    outlineHoverText: 'text-[#f9f0e5]',
    outlineHoverFlower: 'group-hover:text-[#c9fcff] group-focus-visible:text-[#c9fcff]',
    filledBg: 'bg-[#5300ff]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#5300ff]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#c9fcff]',
    filledHoverFlower: 'group-hover:text-[#c9fcff] group-focus-visible:text-[#c9fcff]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  },
  cyan: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#c9fcff]',
    outlineIdleText: 'text-[#c9fcff]',
    outlineFillLayer: 'bg-[#c9fcff]',
    outlineHoverText: 'text-[#062b42]',
    outlineHoverFlower: 'group-hover:text-[#5300ff] group-focus-visible:text-[#5300ff]',
    filledBg: 'bg-[#c9fcff]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#c9fcff]',
    filledIdleText: 'text-[#062b42]',
    filledFillLayer: 'bg-white',
    filledHoverText: 'text-[#062b42]',
    filledHoverFlower: 'group-hover:text-[#ff4a22] group-focus-visible:text-[#ff4a22]',
    focusRing: 'focus-visible:ring-white'
  }
};

/**
 * Exact Jemini two-part capsule button:
 * - Left-to-right horizontal fill curtain (`width: 112%`, `-translate-x-[104%]` -> `translate-x-0`)
 * - Crisp inset border overlay above fill layer (`z-20`)
 * - Single-grid stacked label roll swap (`idleText` rolls out top, `contrastText` rolls in from bottom)
 * - Dual-origin diagonal arrow swap (`origin-top-right scale-0` out / `origin-bottom-left scale-100` in)
 * - 180deg rotating 6-petal flower
 */
export const JeminiActionPill: React.FC<JeminiActionPillProps> = ({
  label,
  onClick,
  type = 'button',
  tone = 'orange',
  variant = 'outline',
  size = 'md',
  disabled = false,
  fullWidth = false,
  id,
  className = ''
}) => {
  const shouldReduceMotion = useReducedMotion();
  const p = ACTION_TONE_STYLES[tone];

  const heightCls = size === 'lg' ? 'h-[52px] px-7 text-[16px]' : 'h-[44px] px-6 text-[15px]';
  const iconCls = size === 'lg' ? 'h-[52px] px-4' : 'h-[44px] px-3.5';

  const containerBg = variant === 'filled' ? p.filledBg : p.outlineBg;
  const ringShadow = variant === 'filled' ? p.filledRing : p.outlineRing;
  const idleText = variant === 'filled' ? p.filledIdleText : p.outlineIdleText;
  const fillLayer = variant === 'filled' ? p.filledFillLayer : p.outlineFillLayer;
  const hoverText = variant === 'filled' ? p.filledHoverText : p.outlineHoverText;
  const hoverFlower = variant === 'filled' ? p.filledHoverFlower : p.outlineHoverFlower;

  return (
    <motion.button
      id={id}
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileTap={shouldReduceMotion || disabled ? undefined : { scale: 0.96 }}
      transition={{ duration: 0.14 }}
      className={`group inline-flex items-center gap-1.5 rounded-full select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${p.focusRing} ${
        fullWidth ? 'w-full' : ''
      } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'} ${className}`}
    >
      {/* Part 1: Label Capsule */}
      <span
        className={`relative overflow-hidden inline-flex items-center justify-center rounded-full sg-jm-sans font-normal tracking-[-0.025em] whitespace-nowrap ${
          fullWidth ? 'flex-1 min-w-0' : 'shrink-0'
        } ${heightCls} ${containerBg}`}
      >
        {/* Crisp top border ring */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-full z-20 ${ringShadow}`}
        />

        {/* Horizontal Left-to-Right Fill Curtain */}
        {!disabled && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${fillLayer}`}
          />
        )}

        {/* Dual-Stack Vertical Roll Text */}
        <span className="relative z-10 grid place-items-center overflow-hidden">
          <span
            className={`col-start-1 row-start-1 whitespace-nowrap transition-all duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              disabled
                ? ''
                : 'group-hover:-translate-y-[140%] group-hover:opacity-0 group-focus-visible:-translate-y-[140%] group-focus-visible:opacity-0'
            } ${idleText}`}
          >
            {label}
          </span>
          {!disabled && (
            <span
              aria-hidden="true"
              className={`col-start-1 row-start-1 whitespace-nowrap translate-y-[140%] opacity-0 transition-all duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 ${hoverText}`}
            >
              {label}
            </span>
          )}
        </span>
      </span>

      {/* Part 2: Companion Icon Capsule (↗ + ✿) */}
      <span
        aria-hidden="true"
        className={`relative overflow-hidden inline-flex items-center justify-center gap-2 rounded-full shrink-0 ${iconCls} ${containerBg}`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-full z-20 ${ringShadow}`}
        />

        {!disabled && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${fillLayer}`}
          />
        )}

        {/* Dual-origin diagonal arrow swap */}
        <span className="relative z-10 w-4 h-4 inline-flex items-center justify-center">
          <ArrowUpRight
            className={`absolute inset-0 w-4 h-4 origin-top-right transition-all duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              disabled
                ? ''
                : 'group-hover:scale-0 group-hover:opacity-0 group-focus-visible:scale-0 group-focus-visible:opacity-0'
            } ${idleText}`}
          />
          {!disabled && (
            <ArrowUpRight
              className={`absolute inset-0 w-4 h-4 origin-bottom-left scale-0 opacity-0 transition-all duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100 ${hoverText}`}
            />
          )}
        </span>

        {/* 180deg rotating flower mark */}
        <span
          className={`relative z-10 inline-flex transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            disabled
              ? idleText
              : `${idleText} ${hoverFlower} group-hover:rotate-180 group-focus-visible:rotate-180`
          }`}
        >
          <FlowerMark className="w-3.5 h-3.5 transition-colors duration-300" />
        </span>
      </span>
    </motion.button>
  );
};

interface JeminiFilledButtonProps {
  label: string;
  onClick?: () => void;
  type?: 'button' | 'submit';
  tone?: 'orange' | 'navy' | 'cream' | 'violet' | 'cyan' | 'white';
  variant?: 'outline' | 'filled';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  fullWidth?: boolean;
  id?: string;
  className?: string;
}

const SOLID_BUTTON_STYLES: Record<
  NonNullable<JeminiFilledButtonProps['tone']>,
  {
    outlineBg: string;
    outlineRing: string;
    outlineIdleText: string;
    outlineFillLayer: string;
    outlineHoverText: string;
    filledBg: string;
    filledRing: string;
    filledIdleText: string;
    filledFillLayer: string;
    filledHoverText: string;
    focusRing: string;
  }
> = {
  orange: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#ff4a22]',
    outlineIdleText: 'text-[#ff4a22]',
    outlineFillLayer: 'bg-[#ff4a22]',
    outlineHoverText: 'text-[#f9f0e5]',
    filledBg: 'bg-[#ff4a22]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#ff4a22]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  navy: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#062b42]',
    outlineIdleText: 'text-[#062b42]',
    outlineFillLayer: 'bg-[#062b42]',
    outlineHoverText: 'text-[#f9f0e5]',
    filledBg: 'bg-[#062b42]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#062b42]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#5300ff]',
    filledHoverText: 'text-[#c9fcff]',
    focusRing: 'focus-visible:ring-white'
  },
  cream: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#f9f0e5]',
    outlineIdleText: 'text-[#f9f0e5]',
    outlineFillLayer: 'bg-[#f9f0e5]',
    outlineHoverText: 'text-[#ff4a22]',
    filledBg: 'bg-[#f9f0e5]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#f9f0e5]',
    filledIdleText: 'text-[#ff4a22]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-white'
  },
  violet: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#5300ff]',
    outlineIdleText: 'text-[#5300ff]',
    outlineFillLayer: 'bg-[#5300ff]',
    outlineHoverText: 'text-[#f9f0e5]',
    filledBg: 'bg-[#5300ff]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#5300ff]',
    filledIdleText: 'text-[#f9f0e5]',
    filledFillLayer: 'bg-[#ff4a22]',
    filledHoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  },
  cyan: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#c9fcff]',
    outlineIdleText: 'text-[#c9fcff]',
    outlineFillLayer: 'bg-[#c9fcff]',
    outlineHoverText: 'text-[#062b42]',
    filledBg: 'bg-[#c9fcff]',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#c9fcff]',
    filledIdleText: 'text-[#062b42]',
    filledFillLayer: 'bg-white',
    filledHoverText: 'text-[#062b42]',
    focusRing: 'focus-visible:ring-white'
  },
  white: {
    outlineBg: 'bg-transparent',
    outlineRing: 'shadow-[inset_0_0_0_1px_#ffffff]',
    outlineIdleText: 'text-white',
    outlineFillLayer: 'bg-white',
    outlineHoverText: 'text-[#062b42]',
    filledBg: 'bg-white',
    filledRing: 'shadow-[inset_0_0_0_1.5px_#ffffff]',
    filledIdleText: 'text-[#ff4a22]',
    filledFillLayer: 'bg-[#062b42]',
    filledHoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#062b42]'
  }
};

/**
 * Single pill button with Jemini left-to-right horizontal sweep fill,
 * outlined at idle by default so color fills dynamically on hover/focus.
 */
export const JeminiFilledButton: React.FC<JeminiFilledButtonProps> = ({
  label,
  onClick,
  type = 'button',
  tone = 'orange',
  variant = 'outline',
  size = 'md',
  disabled = false,
  fullWidth = false,
  id,
  className = ''
}) => {
  const shouldReduceMotion = useReducedMotion();
  const s = SOLID_BUTTON_STYLES[tone];
  const sizeCls =
    size === 'sm'
      ? 'h-[42px] px-5 text-[15px]'
      : size === 'lg'
      ? 'h-[52px] px-7 text-[16px]'
      : 'h-[44px] px-6 text-[15px]';

  const bgCls = variant === 'filled' ? s.filledBg : s.outlineBg;
  const ringCls = variant === 'filled' ? s.filledRing : s.outlineRing;
  const idleTextCls = variant === 'filled' ? s.filledIdleText : s.outlineIdleText;
  const fillLayerCls = variant === 'filled' ? s.filledFillLayer : s.outlineFillLayer;
  const hoverTextCls = variant === 'filled' ? s.filledHoverText : s.outlineHoverText;

  return (
    <motion.button
      id={id}
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileTap={shouldReduceMotion || disabled ? undefined : { scale: 0.96 }}
      transition={{ duration: 0.14 }}
      className={`group relative overflow-hidden inline-flex items-center justify-center rounded-full sg-jm-sans font-normal tracking-[-0.025em] whitespace-nowrap shrink-0 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${s.focusRing} ${
        fullWidth ? 'w-full' : ''
      } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'} ${sizeCls} ${bgCls} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-full z-20 ${ringCls}`}
      />

      {!disabled && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${fillLayerCls}`}
        />
      )}

      <span className="relative z-10 grid place-items-center overflow-hidden">
        <span
          className={`col-start-1 row-start-1 whitespace-nowrap transition-all duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            disabled
              ? ''
              : 'group-hover:-translate-y-[140%] group-hover:opacity-0 group-focus-visible:-translate-y-[140%] group-focus-visible:opacity-0'
          } ${idleTextCls}`}
        >
          {label}
        </span>
        {!disabled && (
          <span
            aria-hidden="true"
            className={`col-start-1 row-start-1 whitespace-nowrap translate-y-[140%] opacity-0 transition-all duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 ${hoverTextCls}`}
          >
            {label}
          </span>
        )}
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
