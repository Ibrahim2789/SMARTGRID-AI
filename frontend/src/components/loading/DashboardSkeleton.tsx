import React from 'react';
import { SkeletonBlock, SkeletonText } from './SkeletonPrimitives';

interface DashboardSkeletonProps {
  showHero?: boolean;
  metricCount?: number;
  cardCount?: number;
}

export const DashboardSkeleton: React.FC<DashboardSkeletonProps> = ({
  showHero = true,
  metricCount = 4,
  cardCount = 4
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading dashboard"
      className="space-y-6 animate-fadeIn"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#062b42]/12">
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-64 sm:w-80 rounded-xl" />
          <SkeletonBlock className="h-3.5 w-44 rounded-md" />
        </div>
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="h-9 w-32 rounded-full" />
          <SkeletonBlock className="h-9 w-36 rounded-full" />
        </div>
      </div>

      {/* Hero Banner */}
      {showHero && (
        <div className="rounded-2xl border border-[#062b42]/12 bg-white p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 flex-1 max-w-xl">
            <SkeletonBlock className="h-3 w-28 rounded-md" />
            <SkeletonBlock className="h-7 w-72 sm:w-96 rounded-lg" />
            <SkeletonText lines={2} lastLineWidth="60%" />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <SkeletonBlock className="h-10 w-36 rounded-full" />
            <SkeletonBlock className="h-10 w-32 rounded-full" />
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="bg-white border border-[#062b42]/12 rounded-[22px] shadow-[0_6px_22px_-12px_rgba(6,43,66,0.10)] overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10">
          {Array.from({ length: metricCount }).map((_, idx) => (
            <div key={idx} className="p-4 sm:px-5 space-y-2">
              <SkeletonBlock className="h-3 w-24 rounded" />
              <SkeletonBlock className="h-7 w-16 rounded-md" />
            </div>
          ))}
        </div>
      </div>

      {/* Grid Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {Array.from({ length: cardCount }).map((_, idx) => (
          <div key={idx} className="bg-white border border-[#062b42]/12 rounded-[22px] shadow-[0_6px_22px_-12px_rgba(6,43,66,0.10)] p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#062b42]/10">
              <SkeletonBlock className="h-5 w-40 rounded-md" />
              <SkeletonBlock className="h-4 w-20 rounded-md" />
            </div>
            <div className="space-y-3">
              <SkeletonBlock className="h-12 w-full rounded-xl" />
              <SkeletonBlock className="h-12 w-full rounded-xl" />
              <SkeletonBlock className="h-12 w-5/6 rounded-xl" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
