import React from 'react';
import { ChevronRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { FlowerMark } from '../landing/JeminiPrimitives';

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

export const Breadcrumbs: React.FC<{
  items: BreadcrumbItem[];
  className?: string;
}> = ({ items, className = '' }) => {
  if (items.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb" className={`flex items-center flex-wrap gap-1.5 ${className}`}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && (
              <ChevronRight className="w-3.5 h-3.5 text-[#062b42]/40 shrink-0" aria-hidden="true" />
            )}
            {item.onClick && !isLast ? (
              <button
                type="button"
                onClick={item.onClick}
                className="text-[12px] font-medium text-[#062b42]/68 hover:text-[#ff4a22] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={`text-[12px] ${
                  isLast ? 'font-semibold text-[#062b42]' : 'font-medium text-[#062b42]/68'
                }`}
              >
                {item.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
};

export interface PageHeaderProps {
  breadcrumbs?: BreadcrumbItem[];
  kicker?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  breadcrumbs,
  kicker,
  title,
  subtitle,
  actions,
  className = ''
}) => (
  <header
    className={`pb-5 border-b border-[#062b42]/12 flex flex-col lg:flex-row lg:items-end justify-between gap-4 ${className}`}
  >
    <div className="space-y-2 min-w-0">
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
      {kicker && (
        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-[#ff4a22]">
          <FlowerMark className="w-3 h-3" />
          <span>{kicker}</span>
        </div>
      )}
      <h1 className="font-serif-editorial text-[28px] sm:text-[34px] font-light text-[#062b42] tracking-[-0.025em] leading-[1.12]">
        {title}
      </h1>
      {subtitle && (
        <p className="text-[13.5px] text-[#062b42]/72 max-w-2xl leading-relaxed">{subtitle}</p>
      )}
    </div>

    {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
  </header>
);

export const SectionContainer: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`space-y-6 ${className}`}>{children}</div>
);

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number;
}

export interface SegmentedTabsProps<T extends string = string> {
  value: T;
  onChange: (next: T) => void;
  items: Array<SegmentedTabItem<T>>;
  layoutId?: string;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedTabs<T extends string = string>({
  value,
  onChange,
  items,
  layoutId = 'sg-segmented-tab',
  ariaLabel = 'Section selector',
  className = ''
}: SegmentedTabsProps<T>) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 p-1.5 rounded-2xl bg-[#f3e6d6]/85 border border-[#062b42]/12 ${className}`}
    >
      {items.map(item => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(item.id)}
            className={`relative px-3.5 py-1.5 rounded-xl text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] ${
              selected ? 'text-[#f9f0e5]' : 'text-[#062b42]/74 hover:text-[#062b42]'
            }`}
          >
            {selected && (
              <motion.span
                layoutId={shouldReduceMotion ? undefined : layoutId}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="absolute inset-0 rounded-xl bg-[#062b42] shadow-[0_6px_16px_-6px_rgba(6,43,66,0.45)]"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono-tabular ${
                    selected
                      ? 'bg-white/18 text-[#c9fcff]'
                      : 'bg-white text-[#062b42]/75'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
