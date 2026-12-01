import React from 'react';
import { SkeletonBlock, SkeletonText } from './SkeletonPrimitives';

interface PageSkeletonProps {
  cards?: number;
  columns?: 1 | 2;
  showHeaderActions?: boolean;
}

export const PageSkeleton: React.FC<PageSkeletonProps> = ({
  cards = 4,
  columns = 2,
  showHeaderActions = true
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading page content"
      className="space-y-6 animate-fadeIn"
    >
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div className="space-y-2">
          <SkeletonBlock className="h-8 w-56 sm:w-72 rounded-xl" />
          <SkeletonBlock className="h-3.5 w-40 rounded-md" />
        </div>
        {showHeaderActions && (
          <div className="flex items-center gap-2.5">
            <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
            <SkeletonBlock className="h-9 w-32 rounded-[10px]" />
          </div>
        )}
      </div>

      {/* Content Grid */}
      <div
        className={`grid grid-cols-1 ${
          columns === 2 ? 'lg:grid-cols-12' : ''
        } gap-6`}
      >
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className={`${
              columns === 2 ? 'lg:col-span-6' : ''
            } sf-card-white p-5 sm:p-6 space-y-4`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#E4E2DA]">
              <SkeletonBlock className="h-5 w-40 rounded-md" />
              <SkeletonBlock className="h-4 w-16 rounded-md" />
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SkeletonBlock className="h-10 w-full rounded-[10px]" />
                <SkeletonBlock className="h-10 w-full rounded-[10px]" />
              </div>
              <SkeletonText lines={2} lastLineWidth="78%" />
            </div>
            <div className="pt-3 border-t border-[#E4E2DA] flex justify-end gap-2">
              <SkeletonBlock className="h-8 w-24 rounded-[10px]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
