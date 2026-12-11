import React from "react";

/** Shimmering placeholder blocks used while panels load (loading skeletons). */

export const Skeleton: React.FC<{ className?: string }> = ({
  className = "",
}) => (
  <div
    className={`animate-pulse rounded bg-gray-800/80 ${className}`}
    aria-hidden
  />
);

/** skeleton rows for a list panel (match list, standings, recent games) */
export const SkeletonRows: React.FC<{ rows?: number; className?: string }> = ({
  rows = 5,
  className = "",
}) => (
  <div className={`flex flex-col gap-2 ${className}`} aria-busy>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex flex-col gap-1.5">
        <Skeleton className="h-3.5 w-3/4" />
        <Skeleton className="h-2.5 w-1/2" />
      </div>
    ))}
  </div>
);

/** skeleton for a stat grid (career totals, economy tiers) */
export const SkeletonStats: React.FC<{ items?: number }> = ({
  items = 6,
}) => (
  <div className="grid grid-cols-3 gap-2" aria-busy>
    {Array.from({ length: items }, (_, i) => (
      <div key={i} className="flex flex-col gap-1">
        <Skeleton className="h-2.5 w-10" />
        <Skeleton className="h-5 w-14" />
      </div>
    ))}
  </div>
);

export default Skeleton;
