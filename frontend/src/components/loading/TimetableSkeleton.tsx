import React from 'react';
import { SkeletonBlock } from './SkeletonPrimitives';

export const TimetableSkeleton: React.FC = () => {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const rows = [0, 1, 2, 3, 4, 5];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading timetable grid"
      className="space-y-6 animate-fadeIn"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#062b42]/12">
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-64 rounded-xl" />
          <SkeletonBlock className="h-3.5 w-48 rounded-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SkeletonBlock className="h-9 w-28 rounded-full" />
          <SkeletonBlock className="h-9 w-28 rounded-full" />
          <SkeletonBlock className="h-9 w-36 rounded-full" />
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-[#062b42]/12 rounded-[22px] shadow-[0_6px_22px_-12px_rgba(6,43,66,0.10)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SkeletonBlock className="h-8 w-24 rounded-full" />
          <SkeletonBlock className="h-8 w-24 rounded-full" />
          <SkeletonBlock className="h-8 w-24 rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-9 w-44 rounded-xl" />
          <SkeletonBlock className="h-9 w-44 rounded-xl" />
        </div>
      </div>

      {/* Matrix Grid */}
      <div className="bg-white border border-[#062b42]/12 rounded-[22px] shadow-[0_6px_22px_-12px_rgba(6,43,66,0.10)] overflow-hidden">
        <div className="overflow-x-auto">
          <div className="min-w-[720px]">
            {/* Column Headers */}
            <div className="grid grid-cols-6 border-b border-[#062b42]/12 bg-[#f9f0e5]/80">
              <div className="p-3 border-r border-[#062b42]/12">
                <SkeletonBlock className="h-3.5 w-16 rounded" />
              </div>
              {days.map(day => (
                <div key={day} className="p-3 border-r last:border-r-0 border-[#062b42]/12">
                  <SkeletonBlock className="h-3.5 w-12 rounded mx-auto" />
                </div>
              ))}
            </div>

            {/* Period Rows */}
            {rows.map(rowIdx => (
              <div
                key={rowIdx}
                className="grid grid-cols-6 border-b last:border-b-0 border-[#062b42]/10"
              >
                <div className="p-3 border-r border-[#062b42]/10 bg-[#f9f0e5]/45 space-y-1.5">
                  <SkeletonBlock className="h-3.5 w-14 rounded" />
                  <SkeletonBlock className="h-2.5 w-20 rounded" />
                </div>
                {days.map((day, colIdx) => {
                  const hasBlock = (rowIdx + colIdx) % 2 === 0;
                  return (
                    <div
                      key={`${rowIdx}-${day}`}
                      className="p-2 border-r last:border-r-0 border-[#062b42]/10 min-h-[76px]"
                    >
                      {hasBlock ? (
                        <div className="h-full rounded-xl border border-[#062b42]/12 bg-[#f9f0e5]/75 p-2.5 space-y-1.5">
                          <SkeletonBlock className="h-3 w-16 rounded" />
                          <SkeletonBlock className="h-3.5 w-24 rounded" />
                          <SkeletonBlock className="h-2.5 w-20 rounded" />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
