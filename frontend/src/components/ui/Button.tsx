import React from 'react';
import { Loader2 } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
export {
  FlowerMark,
  RollingNavText,
  JeminiActionPill,
  JeminiFilledButton,
  type JeminiButtonTone
} from '../landing/JeminiPrimitives';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'ghost'
  | 'destructive'
  | 'violet';

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Outlined idle -> horizontal sweep fill on hover (default), or pre-filled -> dark navy sweep. */
  fillStyle?: 'outline' | 'filled';
  loading?: boolean;
  loadingText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-8 px-3.5 text-[12px] gap-1.5',
  sm: 'h-9.5 px-4 text-[13px] gap-2',
  md: 'h-11 px-5 text-[14px] gap-2',
  lg: 'h-[50px] px-6 text-[15px] gap-2.5'
};

interface VariantSpec {
  idleBg: string;
  ring: string;
  idleText: string;
  fillLayer: string;
  hoverText: string;
  focusRing: string;
}

const OUTLINE_VARIANTS: Record<ButtonVariant, VariantSpec> = {
  primary: {
    idleBg: 'bg-white/95',
    ring: 'shadow-[inset_0_0_0_1.5px_#ff4a22]',
    idleText: 'text-[#ff4a22]',
    fillLayer: 'bg-[#ff4a22]',
    hoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  secondary: {
    idleBg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1px_rgba(6,43,66,0.22)]',
    idleText: 'text-[#062b42]',
    fillLayer: 'bg-[#062b42]',
    hoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  },
  tertiary: {
    idleBg: 'bg-[#f9f0e5]/85',
    ring: 'shadow-[inset_0_0_0_1px_rgba(6,43,66,0.14)]',
    idleText: 'text-[#062b42]',
    fillLayer: 'bg-[#dddcff]',
    hoverText: 'text-[#062b42]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  ghost: {
    idleBg: 'bg-transparent',
    ring: 'shadow-none',
    idleText: 'text-[#062b42]/80',
    fillLayer: 'bg-[#f3e6d6]/75',
    hoverText: 'text-[#062b42]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  destructive: {
    idleBg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1.5px_#dc2626]',
    idleText: 'text-[#dc2626]',
    fillLayer: 'bg-[#dc2626]',
    hoverText: 'text-white',
    focusRing: 'focus-visible:ring-[#dc2626]'
  },
  violet: {
    idleBg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1.5px_#5300ff]',
    idleText: 'text-[#5300ff]',
    fillLayer: 'bg-[#5300ff]',
    hoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  }
};

const FILLED_VARIANTS: Record<ButtonVariant, VariantSpec> = {
  primary: {
    idleBg: 'bg-[#ff4a22]',
    ring: 'shadow-[inset_0_0_0_1.5px_#ff4a22]',
    idleText: 'text-[#f9f0e5]',
    fillLayer: 'bg-[#062b42]',
    hoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#062b42]'
  },
  secondary: {
    idleBg: 'bg-[#062b42]',
    ring: 'shadow-[inset_0_0_0_1.5px_#062b42]',
    idleText: 'text-[#f9f0e5]',
    fillLayer: 'bg-[#ff4a22]',
    hoverText: 'text-[#f9f0e5]',
    focusRing: 'focus-visible:ring-[#ff4a22]'
  },
  tertiary: OUTLINE_VARIANTS.tertiary,
  ghost: OUTLINE_VARIANTS.ghost,
  destructive: {
    idleBg: 'bg-[#dc2626]',
    ring: 'shadow-[inset_0_0_0_1.5px_#dc2626]',
    idleText: 'text-white',
    fillLayer: 'bg-[#991b1b]',
    hoverText: 'text-white',
    focusRing: 'focus-visible:ring-[#dc2626]'
  },
  violet: {
    idleBg: 'bg-[#5300ff]',
    ring: 'shadow-[inset_0_0_0_1.5px_#5300ff]',
    idleText: 'text-[#f9f0e5]',
    fillLayer: 'bg-[#062b42]',
    hoverText: 'text-[#c9fcff]',
    focusRing: 'focus-visible:ring-[#5300ff]'
  }
};

/**
 * Standardized SmartGrid AI Button with Jemini left-to-right horizontal color-fill curtain,
 * inset crisp border overlay, dual-stack vertical text swap for plain labels, and full loading/disabled support.
 */
export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  fillStyle = 'outline',
  loading = false,
  loadingText,
  leftIcon,
  rightIcon,
  fullWidth = false,
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}) => {
  const shouldReduceMotion = useReducedMotion();
  const isDisabled = Boolean(disabled || loading);
  const spec =
    fillStyle === 'filled' ? FILLED_VARIANTS[variant] : OUTLINE_VARIANTS[variant];
  const isStringOrNumber = typeof children === 'string' || typeof children === 'number';

  return (
    <motion.button
      type={type}
      disabled={isDisabled}
      whileTap={shouldReduceMotion || isDisabled ? undefined : { scale: 0.97 }}
      transition={{ duration: 0.14 }}
      className={`group relative overflow-hidden inline-flex items-center justify-center rounded-full font-medium tracking-[-0.02em] whitespace-nowrap select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${spec.focusRing} ${
        SIZE_CLASSES[size]
      } ${spec.idleBg} ${fullWidth ? 'w-full' : 'shrink-0'} ${
        isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
      {...(rest as any)}
    >
      {/* Crisp Inset Border Ring above fill sweep */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-full z-20 ${spec.ring}`}
      />

      {/* Horizontal Left-to-Right Color Fill Curtain */}
      {!isDisabled && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${spec.fillLayer}`}
        />
      )}

      {/* Content Slot */}
      {loading ? (
        <span className={`relative z-10 inline-flex items-center gap-2 ${spec.idleText}`}>
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{loadingText ?? children}</span>
        </span>
      ) : (
        <span className="relative z-10 inline-flex items-center justify-center gap-2">
          {leftIcon && (
            <span
              className={`inline-flex items-center shrink-0 transition-colors duration-300 ${spec.idleText} ${
                !isDisabled
                  ? variant === 'tertiary' || variant === 'ghost'
                    ? 'group-hover:text-[#062b42] group-focus-visible:text-[#062b42]'
                    : variant === 'destructive'
                    ? 'group-hover:text-white group-focus-visible:text-white'
                    : 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]'
                  : ''
              }`}
            >
              {leftIcon}
            </span>
          )}

          {isStringOrNumber ? (
            <span className="grid place-items-center overflow-hidden">
              <span
                className={`col-start-1 row-start-1 whitespace-nowrap transition-all duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isDisabled
                    ? ''
                    : 'group-hover:-translate-y-[140%] group-hover:opacity-0 group-focus-visible:-translate-y-[140%] group-focus-visible:opacity-0'
                } ${spec.idleText}`}
              >
                {children}
              </span>
              {!isDisabled && (
                <span
                  aria-hidden="true"
                  className={`col-start-1 row-start-1 whitespace-nowrap translate-y-[140%] opacity-0 transition-all duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 ${spec.hoverText}`}
                >
                  {children}
                </span>
              )}
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 transition-colors duration-300 ${spec.idleText} ${
                !isDisabled
                  ? variant === 'tertiary' || variant === 'ghost'
                    ? 'group-hover:text-[#062b42]'
                    : variant === 'destructive'
                    ? 'group-hover:text-white'
                    : 'group-hover:text-[#f9f0e5]'
                  : ''
              }`}
            >
              {children}
            </span>
          )}

          {rightIcon && (
            <span
              className={`inline-flex items-center shrink-0 transition-colors duration-300 ${spec.idleText} ${
                !isDisabled
                  ? variant === 'tertiary' || variant === 'ghost'
                    ? 'group-hover:text-[#062b42] group-focus-visible:text-[#062b42]'
                    : variant === 'destructive'
                    ? 'group-hover:text-white group-focus-visible:text-white'
                    : 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]'
                  : ''
              }`}
            >
              {rightIcon}
            </span>
          )}
        </span>
      )}
    </motion.button>
  );
};

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  variant?: 'outline' | 'subtle' | 'navy' | 'orange' | 'destructive';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon: React.ReactNode;
}

const ICON_SIZE_MAP: Record<NonNullable<IconButtonProps['size']>, string> = {
  sm: 'w-8 h-8',
  md: 'w-9.5 h-9.5',
  lg: 'w-11 h-11'
};

const ICON_VARIANT_MAP: Record<
  NonNullable<IconButtonProps['variant']>,
  { bg: string; ring: string; idle: string; fill: string; hover: string }
> = {
  outline: {
    bg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1px_rgba(6,43,66,0.18)]',
    idle: 'text-[#062b42]',
    fill: 'bg-[#062b42]',
    hover: 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]'
  },
  subtle: {
    bg: 'bg-[#f9f0e5]/75',
    ring: 'shadow-[inset_0_0_0_1px_rgba(6,43,66,0.12)]',
    idle: 'text-[#062b42]',
    fill: 'bg-[#dddcff]',
    hover: 'group-hover:text-[#062b42] group-focus-visible:text-[#062b42]'
  },
  navy: {
    bg: 'bg-[#062b42]',
    ring: 'shadow-[inset_0_0_0_1px_#062b42]',
    idle: 'text-[#f9f0e5]',
    fill: 'bg-[#ff4a22]',
    hover: 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]'
  },
  orange: {
    bg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1.5px_#ff4a22]',
    idle: 'text-[#ff4a22]',
    fill: 'bg-[#ff4a22]',
    hover: 'group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]'
  },
  destructive: {
    bg: 'bg-white',
    ring: 'shadow-[inset_0_0_0_1px_rgba(220,38,38,0.45)]',
    idle: 'text-[#dc2626]',
    fill: 'bg-[#dc2626]',
    hover: 'group-hover:text-white group-focus-visible:text-white'
  }
};

export const IconButton: React.FC<IconButtonProps> = ({
  variant = 'outline',
  size = 'md',
  loading = false,
  disabled,
  icon,
  className = '',
  type = 'button',
  ...rest
}) => {
  const shouldReduceMotion = useReducedMotion();
  const isDisabled = Boolean(disabled || loading);
  const v = ICON_VARIANT_MAP[variant];

  return (
    <motion.button
      type={type}
      disabled={isDisabled}
      whileTap={shouldReduceMotion || isDisabled ? undefined : { scale: 0.94 }}
      transition={{ duration: 0.14 }}
      className={`group relative overflow-hidden inline-flex items-center justify-center rounded-full shrink-0 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] focus-visible:ring-offset-2 ${
        ICON_SIZE_MAP[size]
      } ${v.bg} ${isDisabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'} ${className}`}
      {...(rest as any)}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-full z-20 ${v.ring}`}
      />
      {!isDisabled && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-[116%] z-[1] -translate-x-[106%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${v.fill}`}
        />
      )}
      <span
        className={`relative z-10 inline-flex items-center justify-center transition-colors duration-250 ${v.idle} ${
          !isDisabled ? v.hover : ''
        }`}
      >
        {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : icon}
      </span>
    </motion.button>
  );
};
