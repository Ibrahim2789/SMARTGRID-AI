import React from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { FlowerMark } from '../landing/JeminiPrimitives';

export interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  elevated?: boolean;
  className?: string;
  children: React.ReactNode;
}

const PAD_MAP = {
  none: '',
  sm: 'p-4',
  md: 'p-5 sm:p-6',
  lg: 'p-6 sm:p-7'
} as const;

export const Card: React.FC<CardProps> = ({
  title,
  subtitle,
  action,
  footer,
  padding = 'md',
  elevated = false,
  className = '',
  children
}) => (
  <section
    className={`bg-white border border-[#062b42]/12 rounded-[22px] transition-all duration-250 ${
      elevated
        ? 'shadow-[0_18px_44px_-22px_rgba(6,43,66,0.20)]'
        : 'shadow-[0_4px_16px_-8px_rgba(6,43,66,0.10)] hover:border-[#062b42]/22'
    } ${className}`}
  >
    {(title || subtitle || action) && (
      <header className="px-5 sm:px-6 pt-5 pb-4 border-b border-[#062b42]/10 flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-[180px] space-y-0.5">
          {title && (
            <h3 className="font-serif-editorial text-[19px] sm:text-[21px] font-normal text-[#062b42] tracking-[-0.02em] leading-snug">
              {title}
            </h3>
          )}
          {subtitle && (
            <p className="text-[12.5px] text-[#062b42]/68 leading-relaxed">{subtitle}</p>
          )}
        </div>
        {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
      </header>
    )}

    <div className={PAD_MAP[padding]}>{children}</div>

    {footer && (
      <footer className="px-5 sm:px-6 py-3.5 border-t border-[#062b42]/10 bg-[#fcf7f1]/70 rounded-b-[22px]">
        {footer}
      </footer>
    )}
  </section>
);

export type MetricAccentTone = 'navy' | 'orange' | 'violet' | 'cyan' | 'cream';

export interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  trend?: {
    label: string;
    direction?: 'up' | 'down' | 'neutral';
  };
  icon?: React.ReactNode;
  accentTone?: MetricAccentTone;
  className?: string;
}

const METRIC_TONE_ACCENT: Record<
  MetricAccentTone,
  { bar: string; iconBg: string; iconInk: string }
> = {
  navy: { bar: 'bg-[#062b42]', iconBg: 'bg-[#062b42]', iconInk: 'text-[#f9f0e5]' },
  orange: { bar: 'bg-[#ff4a22]', iconBg: 'bg-[#ff4a22]', iconInk: 'text-[#f9f0e5]' },
  violet: { bar: 'bg-[#5300ff]', iconBg: 'bg-[#dddcff]', iconInk: 'text-[#5300ff]' },
  cyan: { bar: 'bg-[#22595c]', iconBg: 'bg-[#c9fcff]', iconInk: 'text-[#062b42]' },
  cream: { bar: 'bg-[#062b42]/30', iconBg: 'bg-[#f9f0e5]', iconInk: 'text-[#062b42]' }
};

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  sublabel,
  trend,
  icon,
  accentTone = 'orange',
  className = ''
}) => {
  const tone = METRIC_TONE_ACCENT[accentTone];
  const trendColor =
    trend?.direction === 'up'
      ? 'text-[#14532d] bg-[#dcfce7] border-[#16a34a]/30'
      : trend?.direction === 'down'
      ? 'text-[#991b1b] bg-[#fee2e2] border-[#dc2626]/30'
      : 'text-[#062b42] bg-[#f9f0e5] border-[#062b42]/14';

  return (
    <div
      className={`relative overflow-hidden bg-white border border-[#062b42]/12 rounded-[20px] p-5 shadow-[0_4px_16px_-8px_rgba(6,43,66,0.10)] hover:border-[#062b42]/24 transition-all duration-200 ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/62 truncate">
            {label}
          </span>
          <div className="font-serif-editorial text-[30px] sm:text-[34px] font-normal text-[#062b42] leading-none tracking-[-0.03em] font-mono-tabular">
            {value}
          </div>
        </div>
        {icon && (
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${tone.iconBg} ${tone.iconInk}`}
          >
            {icon}
          </div>
        )}
      </div>

      {(sublabel || trend) && (
        <div className="mt-4 pt-3 border-t border-[#062b42]/8 flex flex-wrap items-center justify-between gap-2">
          {sublabel ? (
            <span className="text-[12px] text-[#062b42]/68 truncate">{sublabel}</span>
          ) : (
            <span />
          )}
          {trend && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${trendColor}`}
            >
              {trend.label}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export interface SummaryCardProps {
  kicker?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  tone?: 'navy' | 'cream' | 'violet' | 'cyan' | 'lavender';
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

const SUMMARY_TONE_STYLES: Record<
  NonNullable<SummaryCardProps['tone']>,
  { shell: string; kicker: string; title: string; body: string; flower: string }
> = {
  navy: {
    shell: 'bg-[#062b42] text-[#f9f0e5] border-white/12 shadow-[0_24px_60px_-28px_rgba(6,43,66,0.45)]',
    kicker: 'text-[#c9fcff]',
    title: 'text-[#f9f0e5]',
    body: 'text-[#f9f0e5]/82',
    flower: '#ff4a22'
  },
  cream: {
    shell: 'bg-[#f9f0e5] text-[#062b42] border-[#062b42]/14 shadow-[0_8px_28px_-16px_rgba(6,43,66,0.12)]',
    kicker: 'text-[#ff4a22]',
    title: 'text-[#062b42]',
    body: 'text-[#062b42]/74',
    flower: '#ff4a22'
  },
  violet: {
    shell: 'bg-[#5300ff] text-[#f9f0e5] border-white/15 shadow-[0_24px_60px_-28px_rgba(83,0,255,0.45)]',
    kicker: 'text-[#c9fcff]',
    title: 'text-[#f9f0e5]',
    body: 'text-[#f9f0e5]/85',
    flower: '#c9fcff'
  },
  cyan: {
    shell: 'bg-[#c9fcff] text-[#062b42] border-[#062b42]/12 shadow-[0_8px_24px_-14px_rgba(6,43,66,0.15)]',
    kicker: 'text-[#22595c]',
    title: 'text-[#062b42]',
    body: 'text-[#062b42]/78',
    flower: '#062b42'
  },
  lavender: {
    shell: 'bg-[#dddcff] text-[#062b42] border-[#062b42]/12 shadow-[0_8px_24px_-14px_rgba(83,0,255,0.16)]',
    kicker: 'text-[#5300ff]',
    title: 'text-[#062b42]',
    body: 'text-[#062b42]/78',
    flower: '#5300ff'
  }
};

export const SummaryCard: React.FC<SummaryCardProps> = ({
  kicker,
  title,
  description,
  tone = 'navy',
  action,
  children,
  className = ''
}) => {
  const s = SUMMARY_TONE_STYLES[tone];

  return (
    <section
      className={`relative overflow-hidden rounded-[26px] border p-6 sm:p-7 ${s.shell} ${className}`}
    >
      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          {kicker && (
            <div
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.09em] ${s.kicker}`}
            >
              <FlowerMark className="w-3 h-3" color={s.flower} />
              <span>{kicker}</span>
            </div>
          )}
          <h2
            className={`font-serif-editorial text-[24px] sm:text-[28px] font-light tracking-[-0.025em] leading-[1.15] ${s.title}`}
          >
            {title}
          </h2>
          {description && (
            <p className={`text-[13.5px] leading-relaxed ${s.body}`}>{description}</p>
          )}
        </div>
        {action && <div className="shrink-0 flex flex-wrap items-center gap-2.5">{action}</div>}
      </div>
      {children && <div className="relative z-10 mt-5">{children}</div>}
    </section>
  );
};

export type StatusCardTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export interface StatusCardProps {
  status: StatusCardTone;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

const STATUS_SPEC: Record<
  StatusCardTone,
  { shell: string; iconWrap: string; title: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  success: {
    shell: 'bg-[#dcfce7]/65 border-[#16a34a]/35 text-[#14532d]',
    iconWrap: 'bg-[#16a34a] text-white',
    title: 'text-[#14532d]',
    Icon: CheckCircle2
  },
  warning: {
    shell: 'bg-[#fef3c7]/75 border-[#d97706]/38 text-[#92400e]',
    iconWrap: 'bg-[#d97706] text-white',
    title: 'text-[#92400e]',
    Icon: AlertTriangle
  },
  error: {
    shell: 'bg-[#fee2e2]/80 border-[#dc2626]/38 text-[#991b1b]',
    iconWrap: 'bg-[#dc2626] text-white',
    title: 'text-[#991b1b]',
    Icon: AlertCircle
  },
  info: {
    shell: 'bg-[#dddcff]/65 border-[#5300ff]/25 text-[#062b42]',
    iconWrap: 'bg-[#5300ff] text-white',
    title: 'text-[#062b42]',
    Icon: Info
  },
  neutral: {
    shell: 'bg-[#fcf7f1] border-[#062b42]/14 text-[#062b42]',
    iconWrap: 'bg-[#062b42] text-[#f9f0e5]',
    title: 'text-[#062b42]',
    Icon: Info
  }
};

export const StatusCard: React.FC<StatusCardProps> = ({
  status,
  title,
  description,
  action,
  className = ''
}) => {
  const spec = STATUS_SPEC[status];
  const Icon = spec.Icon;

  return (
    <div
      className={`rounded-[18px] border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 ${spec.shell} ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${spec.iconWrap}`}
        >
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className={`text-[13.5px] font-semibold leading-snug ${spec.title}`}>{title}</div>
          {description && <div className="text-[12.5px] opacity-85 leading-relaxed">{description}</div>}
        </div>
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
};

export interface InfoPanelProps {
  title?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const InfoPanel: React.FC<InfoPanelProps> = ({
  title,
  icon,
  children,
  className = ''
}) => (
  <div
    className={`rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/12 p-4 sm:p-5 space-y-2 text-[#062b42] ${className}`}
  >
    {title && (
      <div className="flex items-center gap-2 text-[13px] font-semibold text-[#062b42]">
        {icon || <FlowerMark className="w-3.5 h-3.5 text-[#ff4a22]" />}
        <span>{title}</span>
      </div>
    )}
    <div className="text-[12.5px] text-[#062b42]/76 leading-relaxed">{children}</div>
  </div>
);

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className = ''
}) => (
  <div
    className={`rounded-[24px] bg-white border border-dashed border-[#062b42]/22 px-6 py-10 sm:py-12 text-center flex flex-col items-center justify-center space-y-3.5 ${className}`}
  >
    <div className="w-12 h-12 rounded-2xl bg-[#f9f0e5] border border-[#062b42]/12 flex items-center justify-center text-[#ff4a22]">
      {icon || <FlowerMark className="w-5 h-5" />}
    </div>
    <div className="space-y-1 max-w-md">
      <h4 className="font-serif-editorial text-[20px] font-normal text-[#062b42]">{title}</h4>
      {description && (
        <p className="text-[13px] text-[#062b42]/68 leading-relaxed">{description}</p>
      )}
    </div>
    {(action || secondaryAction) && (
      <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
        {action}
        {secondaryAction}
      </div>
    )}
  </div>
);

export interface ProgressBarProps {
  value?: number;
  indeterminate?: boolean;
  label?: string;
  showValue?: boolean;
  tone?: 'orange' | 'navy' | 'violet' | 'success';
  size?: 'sm' | 'md';
  className?: string;
}

const PROGRESS_TONE = {
  orange: 'bg-[#ff4a22]',
  navy: 'bg-[#062b42]',
  violet: 'bg-[#5300ff]',
  success: 'bg-[#16a34a]'
} as const;

export const ProgressBar: React.FC<ProgressBarProps> = ({
  value = 0,
  indeterminate = false,
  label,
  showValue = false,
  tone = 'orange',
  size = 'md',
  className = ''
}) => {
  const clamped = Math.min(100, Math.max(0, value));
  const trackH = size === 'sm' ? 'h-1.5' : 'h-2.5';

  return (
    <div className={`space-y-1.5 ${className}`}>
      {(label || showValue) && (
        <div className="flex items-center justify-between gap-2 text-[12px]">
          {label && <span className="font-medium text-[#062b42]">{label}</span>}
          {showValue && !indeterminate && (
            <span className="font-mono-tabular font-semibold text-[#062b42]/75">
              {Math.round(clamped)}%
            </span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : Math.round(clamped)}
        className={`w-full rounded-full bg-[#f3e6d6] overflow-hidden ${trackH}`}
      >
        {indeterminate ? (
          <div className={`h-full rounded-full sg-indeterminate-bar ${PROGRESS_TONE[tone]}`} />
        ) : (
          <div
            style={{ width: `${clamped}%` }}
            className={`h-full rounded-full transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${PROGRESS_TONE[tone]}`}
          />
        )}
      </div>
    </div>
  );
};
