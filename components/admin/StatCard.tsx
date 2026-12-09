import { LucideIcon } from "lucide-react";

export type StatCardProps = {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  badge?: string;
  loading?: boolean;
  className?: string;
};

export function StatCard({ title, value, subtitle, icon: Icon, badge, loading = false, className }: StatCardProps) {
  if (loading) {
    return <StatCardSkeleton className={className} />;
  }

  return (
    <div className={`rounded-card border border-border bg-surface p-3 sm:p-5 shadow-card transition-shadow hover:shadow-md min-w-0 ${className || ""}`}>
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="min-w-0 truncate text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-muted leading-tight">
          {title}
        </span>
        <div className="flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-surface-muted text-primary">
          <Icon size={16} className="sm:w-[18px] sm:h-[18px]" />
        </div>
      </div>
      <div className="mt-2 sm:mt-3 flex items-baseline gap-1.5 flex-wrap min-w-0">
        <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-base sm:text-2xl font-bold tracking-tight text-ink tabular-nums">
          {value}
        </span>
        {badge && (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] sm:text-[11px] font-medium text-muted shrink-0">
            {badge}
          </span>
        )}
      </div>
      {subtitle && (
        <p className="mt-1 text-[11px] sm:text-xs text-muted leading-tight">
          {subtitle}
        </p>
      )}
    </div>
  );
}

export function StatCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={`rounded-card border border-border bg-surface p-3 sm:p-5 shadow-card min-w-0 animate-pulse ${className || ""}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="h-3 w-20 sm:w-24 bg-slate-200/80 rounded" />
        <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-control bg-slate-200/80 shrink-0" />
      </div>
      <div className="mt-3">
        <div className="h-6 sm:h-7 w-28 sm:w-32 bg-slate-200/80 rounded" />
      </div>
      <div className="mt-2">
        <div className="h-2.5 w-24 sm:w-36 bg-slate-200/80 rounded" />
      </div>
    </div>
  );
}
