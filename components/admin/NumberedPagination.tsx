"use client";

import { useMemo } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import FilterDropdown from "./FilterDropdown";

export type PaginationProps = {
  currentPage: number;
  totalRecords?: number;
  itemsPerPage?: number;
  currentCount: number;
  hasNextPage?: boolean;
  hasPrevPage?: boolean;
  onPageChange: (page: number) => void;
  onNext?: () => void;
  onPrev?: () => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  disabled?: boolean;
  itemLabel?: string; // e.g. "products", "inventory items", "transactions", "users"
  extraLabel?: string;
};

/**
 * Clean, Fully-Responsive Numbered Pagination control matching Deluxe theme.
 *
 * Design & Responsiveness:
 * - Desktop (>= 640px / sm):
 *   - Layout: <<  <  [1]  2  3  4  …  50  >  >>
 *   - Active page: navy blue (#142B4A / bg-primary) with white text
 *   - Inactive pages: white background with subtle silver border (border-border / #E8EDF3)
 *   - Navigation: << (first), < (prev), numbers, > (next), >> (last)
 *   - Dynamic ellipsis window showing nearby pages and boundaries
 *   - Rows-per-page selector aligned neatly on the right
 *   - Clean record range on the left ("Showing 1–10 of 213 products")
 * - Mobile (< 640px):
 *   - Compact controls fitting seamlessly across 320px, 360px, 375px, 390px, 430px
 *   - First (<<) and Last (>>) displayed where space allows (>= 360px / xs breakpoint)
 *   - Previous (<), current page, and Next (>) always accessible
 *   - Non-current pages condensed with ellipsis to avoid overflow
 *   - NO horizontal scrolling required
 *   - Record range and rows-per-page selector neatly aligned and stacked
 */
export function NumberedPagination({
  currentPage,
  totalRecords,
  itemsPerPage = 10,
  currentCount,
  hasNextPage,
  hasPrevPage,
  onPageChange,
  onNext,
  onPrev,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  disabled = false,
  itemLabel = "products",
  extraLabel,
}: PaginationProps) {
  const totalPages =
    typeof totalRecords === "number" && totalRecords >= 0
      ? Math.max(1, Math.ceil(totalRecords / itemsPerPage))
      : undefined;

  // Record range calculation
  const startIdx = currentCount > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0;
  const endIdx = currentCount > 0 ? (currentPage - 1) * itemsPerPage + currentCount : 0;

  // Desktop dynamic pagination numbers with ellipsis: e.g. [1, 2, 3, 4, '…', 50]
  const pageItems = useMemo(() => {
    if (!totalPages || totalPages <= 1) {
      return [1];
    }

    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const items: (number | string)[] = [];

    if (currentPage <= 3) {
      // Beginning: 1 2 3 4 … totalPages
      for (let i = 1; i <= 4; i++) items.push(i);
      items.push("…");
      items.push(totalPages);
    } else if (currentPage === 4) {
      // Transition from start: 1 2 3 4 5 … totalPages
      for (let i = 1; i <= 5; i++) items.push(i);
      items.push("…");
      items.push(totalPages);
    } else if (currentPage >= totalPages - 2) {
      // End: 1 … totalPages-3 totalPages-2 totalPages-1 totalPages
      items.push(1);
      items.push("…");
      for (let i = totalPages - 3; i <= totalPages; i++) items.push(i);
    } else if (currentPage === totalPages - 3) {
      // Transition from end: 1 … totalPages-4 totalPages-3 totalPages-2 totalPages-1 totalPages
      items.push(1);
      items.push("…");
      for (let i = totalPages - 4; i <= totalPages; i++) items.push(i);
    } else {
      // Middle: 1 … currentPage-1 currentPage currentPage+1 … totalPages
      items.push(1);
      items.push("…");
      items.push(currentPage - 1);
      items.push(currentPage);
      items.push(currentPage + 1);
      items.push("…");
      items.push(totalPages);
    }

    return items;
  }, [totalPages, currentPage]);

  // Mobile compact pagination numbers: e.g. [1, 2, '…', 50] or [1, '…', 15, '…', 50]
  const mobilePageItems = useMemo(() => {
    if (!totalPages || totalPages <= 1) {
      return [1];
    }

    if (totalPages <= 4) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    if (currentPage <= 2) {
      return [1, 2, "…", totalPages];
    } else if (currentPage >= totalPages - 1) {
      return [1, "…", totalPages - 1, totalPages];
    } else {
      return [1, "…", currentPage, "…", totalPages];
    }
  }, [totalPages, currentPage]);

  const canGoPrev = (hasPrevPage ?? currentPage > 1) && !disabled;
  const canGoNext = (hasNextPage ?? (totalPages ? currentPage < totalPages : false)) && !disabled;
  const canGoFirst = currentPage > 1 && !disabled;
  const canGoLast = totalPages ? currentPage < totalPages && !disabled : canGoNext;
  const showPaginationControls = Boolean(totalPages && totalPages > 1) || Boolean(hasNextPage) || Boolean(hasPrevPage) || currentPage > 1;

  const handlePrev = () => {
    if (!canGoPrev) return;
    if (onPrev) {
      onPrev();
    } else {
      onPageChange(currentPage - 1);
    }
  };

  const handleNext = () => {
    if (!canGoNext) return;
    if (onNext) {
      onNext();
    } else {
      onPageChange(currentPage + 1);
    }
  };

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border px-3 sm:px-4 py-3 bg-surface text-xs text-muted">
      {/* Top Bar on Mobile / Left Side on Desktop: Record Range */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span>Showing</span>
        <span className="font-semibold text-ink">
          {currentCount === 0 ? "0" : `${startIdx}–${endIdx}`}
        </span>
        {typeof totalRecords === "number" && (
          <>
            <span>of</span>
            <span className="font-semibold text-ink">{totalRecords.toLocaleString()}</span>
            <span>{itemLabel}</span>
          </>
        )}
        {extraLabel && <span className="text-muted/80">{extraLabel}</span>}
      </div>

      {/* Bottom Controls on Mobile / Right Side on Desktop */}
      {showPaginationControls && <div className="flex flex-col sm:flex-row items-center sm:justify-end gap-2.5">
        {/* Rows per page selector on desktop (>= sm) */}
        {onPageSizeChange && (
          <div className="hidden sm:flex items-center gap-1.5 text-xs whitespace-nowrap">
            <label htmlFor="pagination-rows-select" className="text-muted">
              Rows:
            </label>
            <FilterDropdown
              value={String(itemsPerPage)}
              onChange={(value) => onPageSizeChange(Number(value))}
              options={pageSizeOptions.map((opt) => ({ value: String(opt), label: `${opt} / page` }))}
              includeAllOption={false}
              ariaLabel="Rows per page"
              disabled={disabled}
              triggerClassName="h-8 min-w-[76px] rounded-control bg-surface px-2 text-xs font-semibold shadow-sm"
            />
          </div>
        )}

        {/* Mobile Page Controls (< sm): Compact, no horizontal scrolling, << and >> visible where space allows (>= 360px / xs) */}
        <div className="flex sm:hidden items-center justify-center gap-1 w-full">
          {/* Jump to First Page (<<) */}
          <button
            type="button"
            onClick={() => onPageChange(1)}
            disabled={!canGoFirst}
            aria-label="First page"
            title="First page"
            className="hidden xs:inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm shrink-0"
          >
            <ChevronsLeft size={15} />
          </button>

          {/* Previous Page (<) */}
          <button
            type="button"
            onClick={handlePrev}
            disabled={!canGoPrev}
            aria-label="Previous page"
            title="Previous page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm shrink-0"
          >
            <ChevronLeft size={15} />
          </button>

          {/* Compact Numbered Page Buttons for Mobile */}
          {totalPages && totalPages > 1 ? (
            mobilePageItems.map((item, index) => {
              if (typeof item === "string") {
                return (
                  <span
                    key={`mobile-ellipsis-${index}`}
                    className="flex h-8 min-w-[20px] items-center justify-center px-0.5 text-muted text-xs select-none"
                  >
                    …
                  </span>
                );
              }

              const isCurrent = item === currentPage;
              return (
                <button
                  key={`mobile-page-${item}`}
                  type="button"
                  onClick={() => onPageChange(item)}
                  disabled={disabled || isCurrent}
                  aria-current={isCurrent ? "page" : undefined}
                  className={`inline-flex h-8 min-w-[30px] items-center justify-center rounded-control px-2 text-xs font-semibold transition shrink-0 ${
                    isCurrent
                      ? "bg-primary text-white border border-primary font-bold shadow-sm cursor-default"
                      : "bg-surface text-ink border border-border hover:bg-page hover:border-slate-300 disabled:opacity-50 shadow-sm cursor-pointer"
                  }`}
                >
                  {item}
                </button>
              );
            })
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex h-8 min-w-[30px] items-center justify-center rounded-control bg-primary text-white text-xs font-bold border border-primary shadow-sm cursor-default shrink-0"
            >
              {currentPage || 1}
            </button>
          )}

          {/* Next Page (>) */}
          <button
            type="button"
            onClick={handleNext}
            disabled={!canGoNext}
            aria-label="Next page"
            title="Next page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm shrink-0"
          >
            <ChevronRight size={15} />
          </button>

          {/* Jump to Last Page (>>) */}
          <button
            type="button"
            onClick={() => totalPages && onPageChange(totalPages)}
            disabled={!canGoLast}
            aria-label="Last page"
            title="Last page"
            className="hidden xs:inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm shrink-0"
          >
            <ChevronsRight size={15} />
          </button>
        </div>

        {/* Desktop Controls (>= sm): Exactly unchanged numbered pagination design */}
        <div className="hidden sm:flex items-center gap-1 shrink-0">
          {/* Jump to First Page (<<) */}
          <button
            type="button"
            onClick={() => onPageChange(1)}
            disabled={!canGoFirst}
            aria-label="First page"
            title="First page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm"
          >
            <ChevronsLeft size={15} />
          </button>

          {/* Previous Page (<) */}
          <button
            type="button"
            onClick={handlePrev}
            disabled={!canGoPrev}
            aria-label="Previous page"
            title="Previous page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm"
          >
            <ChevronLeft size={15} />
          </button>

          {/* Numbered Page Buttons: [1] 2 3 4 … 50 */}
          {totalPages && totalPages > 1 ? (
            pageItems.map((item, index) => {
              if (typeof item === "string") {
                return (
                  <span
                    key={`ellipsis-${index}`}
                    className="flex h-8 min-w-[28px] sm:min-w-[32px] items-center justify-center px-1 text-muted text-xs select-none"
                  >
                    …
                  </span>
                );
              }

              const isCurrent = item === currentPage;
              return (
                <button
                  key={`page-${item}`}
                  type="button"
                  onClick={() => onPageChange(item)}
                  disabled={disabled || isCurrent}
                  aria-current={isCurrent ? "page" : undefined}
                  className={`inline-flex h-8 min-w-[28px] sm:min-w-[32px] items-center justify-center rounded-control px-2.5 text-xs font-semibold transition ${
                    isCurrent
                      ? "bg-primary text-white border border-primary font-bold shadow-sm cursor-default"
                      : "bg-surface text-ink border border-border hover:bg-page hover:border-slate-300 disabled:opacity-50 shadow-sm cursor-pointer"
                  }`}
                >
                  {item}
                </button>
              );
            })
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex h-8 min-w-[32px] items-center justify-center rounded-control bg-primary text-white text-xs font-bold border border-primary shadow-sm cursor-default"
            >
              {currentPage || 1}
            </button>
          )}

          {/* Next Page (>) */}
          <button
            type="button"
            onClick={handleNext}
            disabled={!canGoNext}
            aria-label="Next page"
            title="Next page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm"
          >
            <ChevronRight size={15} />
          </button>

          {/* Jump to Last Page (>>) */}
          <button
            type="button"
            onClick={() => totalPages && onPageChange(totalPages)}
            disabled={!canGoLast}
            aria-label="Last page"
            title="Last page"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-ink transition hover:bg-page hover:border-slate-300 disabled:opacity-40 disabled:hover:bg-surface disabled:hover:border-border disabled:cursor-not-allowed shadow-sm"
          >
            <ChevronsRight size={15} />
          </button>
        </div>
      </div>}
    </div>
  );
}
