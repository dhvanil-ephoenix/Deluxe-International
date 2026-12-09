import React from "react";

export type SkeletonProps = {
  className?: string;
  style?: React.CSSProperties;
};

export function Skeleton({ className = "", style }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={`animate-pulse motion-reduce:animate-none rounded-control bg-slate-200/80 ${className}`}
    />
  );
}

export function TableSkeleton({
  rows = 5,
  columns = 7,
  className = "",
}: {
  rows?: number;
  columns?: number;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={`overflow-x-auto ${className}`}>
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-surface-muted border-b border-border text-xs uppercase tracking-wider text-muted">
          <tr>
            {Array.from({ length: columns }, (_, index) => (
              <th key={index} className="px-4 py-3.5">
                <Skeleton className="h-3 w-16" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {Array.from({ length: rows }, (_, rowIndex) => (
            <tr key={rowIndex}>
              {Array.from({ length: columns }, (_, colIndex) => (
                <td key={colIndex} className="px-4 py-4">
                  <Skeleton
                    className={`h-4 ${
                      colIndex === 0
                        ? "w-36"
                        : colIndex === columns - 1
                        ? "w-16 ml-auto"
                        : "w-20"
                    }`}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
