import React from 'react';
import { SkeletonBlock } from './SkeletonPrimitives';

interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  showToolbar?: boolean;
  showHeader?: boolean;
  className?: string;
}

export const TableSkeleton: React.FC<TableSkeletonProps> = ({
  rows = 6,
  columns = 5,
  showToolbar = true,
  showHeader = false,
  className = ''
}) => {
  const widthCycle = ['w-28', 'w-44', 'w-24', 'w-32', 'w-20', 'w-36'];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading table data"
      className={`space-y-4 animate-fadeIn ${className}`}
    >
      {showHeader && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
          <div className="space-y-2">
            <SkeletonBlock className="h-8 w-64 rounded-xl" />
            <SkeletonBlock className="h-3.5 w-36 rounded-md" />
          </div>
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-9 w-32 rounded-[10px]" />
            <SkeletonBlock className="h-9 w-36 rounded-[10px]" />
          </div>
        </div>
      )}

      <div className="sf-card-white overflow-hidden">
        {showToolbar && (
          <div className="px-4 py-3.5 border-b border-[#E4E2DA] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <SkeletonBlock className="h-9 w-56 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
            </div>
            <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
          </div>
        )}

        <div className="divide-y divide-[#E4E2DA]">
          {/* Table Header */}
          <div className="px-5 py-3 bg-[#F7F6EF] grid grid-flow-col auto-cols-fr gap-4">
            {Array.from({ length: columns }).map((_, cIdx) => (
              <SkeletonBlock
                key={`th-${cIdx}`}
                className={`h-3 rounded ${cIdx === columns - 1 ? 'ml-auto w-16' : 'w-24'}`}
              />
            ))}
          </div>

          {/* Table Rows */}
          {Array.from({ length: rows }).map((_, rIdx) => (
            <div
              key={`tr-${rIdx}`}
              className="px-5 py-3.5 grid grid-flow-col auto-cols-fr items-center gap-4 bg-white"
            >
              {Array.from({ length: columns }).map((_, cIdx) => {
                const wClass = widthCycle[(rIdx + cIdx) % widthCycle.length];
                return (
                  <SkeletonBlock
                    key={`td-${rIdx}-${cIdx}`}
                    className={`h-3.5 rounded ${
                      cIdx === columns - 1 ? 'ml-auto w-16' : `${wClass} max-w-full`
                    }`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
