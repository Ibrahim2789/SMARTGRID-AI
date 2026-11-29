import React from 'react';

interface SkeletonProps {
  className?: string;
  style?: React.CSSProperties;
}

export const SkeletonBlock: React.FC<SkeletonProps> = ({ className = '', style }) => (
  <div
    aria-hidden="true"
    style={style}
    className={`sg-skeleton rounded-lg ${className}`}
  />
);

export const SkeletonText: React.FC<{
  lines?: number;
  className?: string;
  lastLineWidth?: string;
}> = ({ lines = 2, className = '', lastLineWidth = '68%' }) => (
  <div aria-hidden="true" className={`space-y-2 ${className}`}>
    {Array.from({ length: lines }).map((_, idx) => {
      const isLast = idx === lines - 1 && lines > 1;
      return (
        <div
          key={idx}
          style={isLast ? { width: lastLineWidth } : undefined}
          className="sg-skeleton h-3 rounded-md w-full"
        />
      );
    })}
  </div>
);

export const SkeletonBadge: React.FC<SkeletonProps> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`sg-skeleton h-5 w-20 rounded-md ${className}`}
  />
);
