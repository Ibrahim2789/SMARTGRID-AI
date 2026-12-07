import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchInput } from './FormControls';
import { TableSkeleton } from '../loading';

export type BadgeTone =
  | 'neutral'
  | 'orange'
  | 'navy'
  | 'violet'
  | 'cyan'
  | 'success'
  | 'warning'
  | 'error';

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}

const BADGE_STYLES: Record<BadgeTone, { pill: string; dot: string }> = {
  neutral: {
    pill: 'bg-[#f9f0e5] text-[#062b42] border-[#062b42]/15',
    dot: 'bg-[#062b42]/55'
  },
  orange: {
    pill: 'bg-[#ff4a22]/12 text-[#c9300e] border-[#ff4a22]/30',
    dot: 'bg-[#ff4a22]'
  },
  navy: {
    pill: 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]',
    dot: 'bg-[#c9fcff]'
  },
  violet: {
    pill: 'bg-[#dddcff] text-[#3a00b3] border-[#5300ff]/25',
    dot: 'bg-[#5300ff]'
  },
  cyan: {
    pill: 'bg-[#c9fcff] text-[#062b42] border-[#062b42]/14',
    dot: 'bg-[#22595c]'
  },
  success: {
    pill: 'bg-[#dcfce7] text-[#14532d] border-[#16a34a]/30',
    dot: 'bg-[#16a34a]'
  },
  warning: {
    pill: 'bg-[#fef3c7] text-[#92400e] border-[#d97706]/35',
    dot: 'bg-[#d97706]'
  },
  error: {
    pill: 'bg-[#fee2e2] text-[#991b1b] border-[#dc2626]/32',
    dot: 'bg-[#dc2626]'
  }
};

export const Badge: React.FC<BadgeProps> = ({
  tone = 'neutral',
  dot = false,
  children,
  className = ''
}) => {
  const s = BADGE_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-[-0.01em] whitespace-nowrap ${s.pill} ${className}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`} aria-hidden="true" />}
      {children}
    </span>
  );
};

export interface FilterBarProps {
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search records...',
  filters,
  actions,
  className = ''
}) => (
  <div
    className={`rounded-[18px] bg-white border border-[#062b42]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-[0_2px_10px_-6px_rgba(6,43,66,0.1)] ${className}`}
  >
    <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[220px]">
      {onSearchChange !== undefined && (
        <SearchInput
          size="sm"
          value={searchValue ?? ''}
          onValueChange={onSearchChange}
          placeholder={searchPlaceholder}
          className="w-full sm:w-64"
        />
      )}
      {filters}
    </div>
    {actions && (
      <div className="w-full sm:w-auto min-w-0 flex flex-wrap items-center gap-2 sm:shrink-0">
        {actions}
      </div>
    )}
  </div>
);

export interface DataTableColumn<T> {
  key: string;
  header: React.ReactNode;
  sortable?: boolean;
  align?: 'left' | 'center' | 'right';
  widthClass?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export interface DataTableProps<T> {
  columns: Array<DataTableColumn<T>>;
  data: T[];
  keyExtractor: (row: T, index: number) => string;
  loading?: boolean;
  skeletonRows?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  onSort?: (key: string) => void;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => React.ReactNode;
  emptyState?: React.ReactNode;
  caption?: string;
  className?: string;
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  loading = false,
  skeletonRows = 6,
  sortBy,
  sortDir = 'asc',
  onSort,
  onRowClick,
  rowActions,
  emptyState,
  caption,
  className = ''
}: DataTableProps<T>) {
  if (loading) {
    return (
      <TableSkeleton
        rows={skeletonRows}
        columns={columns.length + (rowActions ? 1 : 0)}
        showToolbar={false}
        className={className}
      />
    );
  }

  if (data.length === 0 && emptyState) {
    return <div className={className}>{emptyState}</div>;
  }

  return (
    <div
      className={`bg-white border border-[#062b42]/12 rounded-[22px] overflow-hidden shadow-[0_6px_22px_-12px_rgba(6,43,66,0.12)] ${className}`}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12">
              {columns.map(col => {
                const isSorted = sortBy === col.key;
                const alignCls =
                  col.align === 'right'
                    ? 'text-right'
                    : col.align === 'center'
                    ? 'text-center'
                    : 'text-left';

                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={`px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/72 whitespace-nowrap ${alignCls} ${
                      col.widthClass || ''
                    }`}
                  >
                    {col.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort(col.key)}
                        className={`inline-flex items-center gap-1.5 hover:text-[#062b42] transition-colors cursor-pointer ${
                          isSorted ? 'text-[#ff4a22]' : ''
                        }`}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowDown className="w-3.5 h-3.5" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3.5 h-3.5 opacity-45" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
              {rowActions && (
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/72 whitespace-nowrap"
                >
                  Actions
                </th>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-[#062b42]/8">
            {data.map((row, idx) => (
              <tr
                key={keyExtractor(row, idx)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`bg-white transition-colors duration-150 ${
                  onRowClick
                    ? 'hover:bg-[#fcf7f1] cursor-pointer'
                    : 'hover:bg-[#fcf7f1]/75'
                }`}
              >
                {columns.map(col => {
                  const alignCls =
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-left';

                  return (
                    <td
                      key={col.key}
                      className={`px-4 py-3.5 text-[13px] text-[#062b42] align-middle ${alignCls}`}
                    >
                      {col.render(row, idx)}
                    </td>
                  );
                })}
                {rowActions && (
                  <td
                    className="px-4 py-3.5 text-right align-middle whitespace-nowrap"
                    onClick={e => e.stopPropagation()}
                  >
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {rowActions(row)}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems?: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  className = ''
}) => {
  if (totalPages <= 1) return null;

  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).slice(
    Math.max(0, page - 3),
    Math.min(totalPages, page + 2)
  );

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 px-1 py-2 text-[12.5px] text-[#062b42]/72 ${className}`}
    >
      <div className="font-mono-tabular">
        {totalItems !== undefined && pageSize !== undefined ? (
          <span>
            Showing {Math.min(totalItems, (page - 1) * pageSize + 1)}–
            {Math.min(totalItems, page * pageSize)} of {totalItems}
          </span>
        ) : (
          <span>
            Page {page} of {totalPages}
          </span>
        )}
      </div>

      <nav aria-label="Pagination" className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
          className="h-8 px-2.5 rounded-full border border-[#062b42]/18 bg-white text-[#062b42] hover:border-[#062b42] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1 transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline text-[12px] font-medium">Prev</span>
        </button>

        {pages.map(p => {
          const active = p === page;
          return (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              aria-current={active ? 'page' : undefined}
              className={`w-8 h-8 rounded-full text-[12px] font-mono-tabular font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-[#062b42] text-[#f9f0e5]'
                  : 'bg-white border border-[#062b42]/14 text-[#062b42] hover:bg-[#f9f0e5]'
              }`}
            >
              {p}
            </button>
          );
        })}

        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
          className="h-8 px-2.5 rounded-full border border-[#062b42]/18 bg-white text-[#062b42] hover:border-[#062b42] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1 transition-colors"
        >
          <span className="hidden sm:inline text-[12px] font-medium">Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </nav>
    </div>
  );
};
