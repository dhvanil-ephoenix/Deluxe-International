"use client";

import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  PlusCircle,
  RefreshCw,
  AlertCircle,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import {
  type ActivityItem,
  getActivityBadgeInfo,
  formatFinishSize,
  formatActivityNote,
  formatQuantity,
  formatActivityDate,
} from "@/lib/activity-helpers";

export type { ActivityItem };

export function RecentActivity({
  items = [],
  loading = false,
  error = null,
  onRetry,
}: {
  items?: ActivityItem[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const renderBadgeIcon = (iconName: string) => {
    switch (iconName) {
      case "PlusCircle":
        return <PlusCircle size={18} />;
      case "Trash2":
        return <Trash2 size={18} />;
      case "ArrowDownLeft":
        return <ArrowDownLeft size={18} />;
      case "ArrowUpRight":
        return <ArrowUpRight size={18} />;
      case "RefreshCw":
        return <RefreshCw size={18} />;
      default:
        return <Activity size={18} />;
    }
  };

  return (
    <section className="rounded-card border border-border bg-surface p-4 sm:p-6 shadow-card min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-4 border-b border-border">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-blue-50 text-primary">
            <Activity size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="font-semibold text-ink text-sm sm:text-base truncate">Recent Activity</h2>
            <p className="text-[11px] sm:text-xs text-muted truncate">Real-time stock movements & warehouse log</p>
          </div>
        </div>
        <Link
          href="/admin/inventory"
          className="text-xs font-semibold text-accent hover:underline shrink-0 self-start sm:self-auto"
        >
          View Full Ledger &rarr;
        </Link>
      </div>

      {/* Activity List */}
      <div className="mt-4 sm:mt-5 space-y-2.5 sm:space-y-3">
        {loading ? (
          <div aria-busy="true" className="space-y-2.5 sm:space-y-3">
            <span role="status" className="sr-only">Loading activity history...</span>
            {Array.from({ length: 4 }, (_, index) => (
              <div
                key={index}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-control border border-border"
              >
                <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                  <div className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-control bg-slate-200/80 animate-pulse" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3.5 w-3/4 max-w-[180px] bg-slate-200/80 animate-pulse rounded-control" />
                    <div className="h-3 w-1/2 max-w-[120px] bg-slate-200/80 animate-pulse rounded-control" />
                  </div>
                </div>
                <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center pl-10 sm:pl-0 shrink-0 gap-1">
                  <div className="h-3.5 w-16 sm:w-20 bg-slate-200/80 animate-pulse rounded-control" />
                  <div className="h-2.5 w-12 sm:w-14 bg-slate-200/80 animate-pulse rounded-control" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="py-8 sm:py-10 text-center">
            <div className="mx-auto flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-red-50 text-red-600 mb-3">
              <AlertCircle size={22} />
            </div>
            <p className="text-sm font-semibold text-ink">Failed to Load Recent Activity</p>
            <p className="text-xs mt-1 max-w-sm mx-auto text-muted px-2">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="mt-4 rounded-control border border-border bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-page shadow-sm transition-colors"
              >
                Try Again
              </button>
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 sm:py-12 text-center text-muted px-2">
            <div className="mx-auto flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-surface-muted text-muted mb-3">
              <Clock size={22} />
            </div>
            <p className="text-sm font-semibold text-ink">No inventory movements recorded yet</p>
            <p className="text-xs mt-1 max-w-sm mx-auto text-muted">
              Stock movements, dispatches, adjustments, and catalog updates will appear here in real-time.
            </p>
            <Link
              href="/admin/inventory"
              className="mt-4 inline-flex items-center gap-1.5 rounded-control bg-primary px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-hover shadow-sm transition-colors"
            >
              Go to Inventory
            </Link>
          </div>
        ) : (
          items.map((item) => {
            const badge = getActivityBadgeInfo(item.movementType, item.reference, item.note || item.reason);
            const variantText = formatFinishSize(item.finish, item.size);
            const noteText = formatActivityNote(item.note, item.reference, item.reason);
            const quantityText = formatQuantity(item.quantity, item.movementType, item.delta);
            const dateText = formatActivityDate(item.timestamp);

            return (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:p-4 rounded-control hover:bg-page transition border border-border min-w-0 bg-surface"
              >
                {/* Left: Icon + Product Details */}
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <span
                    className={`flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-control border ${badge.className}`}
                  >
                    {renderBadgeIcon(badge.iconName)}
                  </span>

                  <div className="min-w-0 flex-1">
                    {/* 1. Product Name (Always prominent) */}
                    <h3
                      className="text-xs sm:text-sm font-bold text-ink truncate"
                      title={item.productName || "Product"}
                    >
                      {item.productName || "Product"}
                    </h3>

                    {/* 2, 3, 4: Structured Metadata Row */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] sm:text-xs text-muted">
                      {/* Activity Type Badge */}
                      <span className="font-semibold text-ink shrink-0">
                        {badge.label}
                      </span>

                      <span className="text-slate-300 select-none">•</span>

                      {/* Finish / Size */}
                      <span
                        className={`shrink-0 ${
                          variantText === "Not available"
                            ? "text-muted/70 italic"
                            : "text-ink/80 font-medium"
                        }`}
                        title={`Finish / Size: ${variantText}`}
                      >
                        {variantText}
                      </span>

                      <span className="text-slate-300 select-none">•</span>

                      {/* Activity Description / Reference Note */}
                      <span
                        className={`truncate max-w-[200px] sm:max-w-[320px] lg:max-w-[420px] ${
                          noteText === "Not available"
                            ? "text-muted/70 italic"
                            : "text-muted italic"
                        }`}
                        title={noteText}
                      >
                        {noteText === "Not available" ? "Not available" : `"${noteText}"`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Quantity and Date/Time */}
                <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center pl-12 sm:pl-0 shrink-0 border-t sm:border-t-0 border-border/40 pt-2 sm:pt-0">
                  <span className="text-xs sm:text-sm font-bold tabular-nums text-ink">
                    {quantityText}
                  </span>
                  <span
                    suppressHydrationWarning
                    className="text-[10px] sm:text-[11px] text-muted block sm:mt-0.5"
                  >
                    {dateText}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
