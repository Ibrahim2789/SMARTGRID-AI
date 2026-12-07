import React from 'react';
import { ChevronRight } from 'lucide-react';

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
                className="text-[12px] font-medium text-[#062b42]/65 hover:text-[#ff4a22] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={`text-[12px] ${
                  isLast ? 'font-semibold text-[#062b42]' : 'font-medium text-[#062b42]/65'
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
    className={`pb-3.5 border-b border-[#062b42]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}
  >
    <div className="space-y-1 min-w-0">
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
      {kicker && (
        <div className="text-[11px] font-medium text-[#062b42]/55 tracking-wide">
          {kicker}
        </div>
      )}
      <h1 className="font-serif-editorial text-[22px] sm:text-[26px] font-normal text-[#062b42] tracking-[-0.02em] leading-[1.15]">
        {title}
      </h1>
      {subtitle && (
        <p className="text-[12.5px] text-[#062b42]/65 max-w-2xl leading-snug">{subtitle}</p>
      )}
    </div>

    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </header>
);

export const SectionContainer: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`space-y-5 ${className}`}>{children}</div>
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
  ariaLabel = 'Section selector',
  className = ''
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#f3e6d6]/75 border border-[#062b42]/10 ${className}`}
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
            className={`relative px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22] ${
              selected
                ? 'bg-[#062b42] text-[#f9f0e5]'
                : 'text-[#062b42]/72 hover:text-[#062b42] hover:bg-white/60'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular ${
                    selected
                      ? 'bg-white/16 text-[#c9fcff]'
                      : 'bg-white text-[#062b42]/72'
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
