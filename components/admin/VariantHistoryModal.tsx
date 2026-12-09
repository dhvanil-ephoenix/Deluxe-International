"use client";

import { useEffect, useState, useCallback } from "react";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  User,
  X,
  Trash2,
} from "lucide-react";
import { ProductGroup, ProductVariant } from "@/lib/validation";
import { AdminModalBackdrop } from "./AdminModalBackdrop";
import { MovementRecordResponse } from "@/app/api/admin/reports/movements/route";
import { readClientCache, refreshClientCache } from "@/lib/client-cache";

type VariantHistoryModalProps = {
  isOpen: boolean;
  onClose: () => void;
  group: ProductGroup;
  variant: ProductVariant;
};

export function VariantHistoryModal({
  isOpen,
  onClose,
  group,
  variant,
}: VariantHistoryModalProps) {
  const [movements, setMovements] = useState<MovementRecordResponse[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Server-side cursor pagination state (10 records per page)
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [hasNextPage, setHasNextPage] = useState<boolean>(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState<number | undefined>(undefined);

  const effectiveGroupId = variant.groupId || group.id;

  const fetchHistoryPage = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        params.set("limit", "10");
        params.set("variantId", variant.id);
        if (effectiveGroupId) {
          params.set("groupId", effectiveGroupId);
        }
        if (cursor) {
          params.set("cursor", cursor);
        }

        const cacheKey = `variant-history:${params.toString()}`;
        const cached = readClientCache<{ items?: MovementRecordResponse[]; hasNextPage?: boolean; nextCursor?: string | null; totalCount?: number }>(cacheKey);
        if (cached) {
          setMovements(cached.value.items || []);
          setHasNextPage(Boolean(cached.value.hasNextPage));
          setNextCursor(cached.value.nextCursor || null);
          if (typeof cached.value.totalCount === "number") setTotalCount(cached.value.totalCount);
          if (!cached.stale) { setLoading(false); return; }
        }
        const data = await refreshClientCache(cacheKey, async () => {
          const res = await fetch(`/api/admin/reports/movements?${params.toString()}`);
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `HTTP ${res.status}: Failed to load variant movement history.`);
          }
          return res.json();
        }, 15_000, 60_000);
        setMovements(data.items || []);
        setHasNextPage(Boolean(data.hasNextPage));
        setNextCursor(data.nextCursor || null);
        if (typeof data.totalCount === "number") {
          setTotalCount(data.totalCount);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load movement history.");
      } finally {
        setLoading(false);
      }
    },
    [variant.id, effectiveGroupId]
  );

  useEffect(() => {
    if (isOpen) {
      setCursorHistory([null]);
      setPageIndex(0);
      setMovements([]);
      fetchHistoryPage(null);
    }
  }, [isOpen, fetchHistoryPage]);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const currentAvailableStock = Number(variant.currentStock ?? variant.totalUnits ?? 0);

  const handleNextPage = () => {
    if (!hasNextPage || !nextCursor || loading) return;
    const nextIdx = pageIndex + 1;
    const newStack = [...cursorHistory];
    newStack[nextIdx] = nextCursor;
    setCursorHistory(newStack);
    setPageIndex(nextIdx);
    fetchHistoryPage(nextCursor);
  };

  const handlePrevPage = () => {
    if (pageIndex === 0 || loading) return;
    const prevIdx = pageIndex - 1;
    setPageIndex(prevIdx);
    fetchHistoryPage(cursorHistory[prevIdx] || null);
  };

  const handleRetry = () => {
    fetchHistoryPage(cursorHistory[pageIndex] || null);
  };

  return (
    <AdminModalBackdrop
      isOpen={isOpen}
      onClose={onClose}
      align="center"
      aria-labelledby="variant-history-dialog-title"
    >
      <div className="my-auto flex max-h-[calc(100vh-1rem)] w-full max-w-2xl flex-col overflow-hidden rounded-card border border-border bg-surface shadow-2xl animate-in fade-in zoom-in-95 duration-150 sm:max-h-[calc(100vh-2rem)] md:max-h-[calc(100vh-3rem)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border bg-surface-muted/50 px-3.5 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-primary/10 text-primary">
              <Clock size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 id="variant-history-dialog-title" className="text-sm font-bold leading-5 text-ink sm:text-base">
                  Variant Movement History
                </h3>
                <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  Audit Log
                </span>
              </div>
              <p className="mt-0.5 break-words text-xs leading-4 text-muted">
                {group.name} — <span className="font-semibold text-ink">{variant.finish} / {variant.size}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="shrink-0 rounded-control p-1.5 text-muted hover:bg-page hover:text-ink transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Current Variant Snapshot Banner */}
        <div className="grid grid-cols-2 gap-2 border-b border-border bg-slate-50/50 p-3 text-xs sm:grid-cols-4 sm:gap-3">
          <div>
            <span className="block text-[11px] text-muted">Finish</span>
            <span className="block break-words font-semibold text-ink">{variant.finish}</span>
          </div>
          <div>
            <span className="block text-[11px] text-muted">Size</span>
            <span className="block break-words font-semibold text-ink">{variant.size}</span>
          </div>
          <div>
            <span className="block text-[11px] text-muted">Current Stock</span>
            <span className="font-bold text-ink tabular-nums">
              {currentAvailableStock.toLocaleString()} units
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-muted">Total Recorded Movements</span>
            <span className="font-bold text-primary tabular-nums">
              {typeof totalCount === "number" ? totalCount : "—"}
            </span>
          </div>
        </div>

        {/* Content Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-5">
          {error && (
            <div className="flex items-center justify-between rounded-control bg-red-50 p-3 text-xs text-red-700 border border-red-200">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={handleRetry}
                className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-1 font-semibold text-red-800 hover:bg-red-200"
              >
                <RefreshCw size={12} />
                <span>Retry</span>
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted space-y-2">
              <Loader2 size={24} className="animate-spin text-primary" />
              <p className="text-xs">Loading ledger entries...</p>
            </div>
          ) : movements.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 mb-3">
                <Package size={22} />
              </div>
              <h4 className="text-sm font-bold text-ink">No Movement History</h4>
              <p className="text-xs text-muted max-w-sm mt-1">
                No Stock In or Stock Out transactions have been recorded yet for this specific variant.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border rounded-card border border-border overflow-hidden">
              {movements.map((record) => {
                const typeLower = String(record.movementType || "").toLowerCase();
                const isExplicitIn =
                  typeLower === "received" ||
                  typeLower === "variant_added" ||
                  typeLower === "product_created" ||
                  typeLower === "initial_stock" ||
                  typeLower.includes("in") ||
                  typeLower.includes("initial") ||
                  typeLower.includes("opening") ||
                  typeLower.includes("create");

                const isExplicitOut =
                  typeLower === "issued" ||
                  typeLower.includes("out") ||
                  typeLower.includes("sale") ||
                  typeLower.includes("dispatch");

                const isReceived =
                  isExplicitIn ||
                  (record.delta !== undefined && Number(record.delta) > 0) ||
                  (!isExplicitOut && Number(record.delta ?? 0) >= 0);

                const isZero = record.quantity === 0 || (Number(record.delta) === 0 && record.quantity === 0);

                const formattedDate = record.timestamp
                  ? new Date(record.timestamp).toLocaleString("en-US", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })
                  : "Date not recorded";

                return (
                  <div
                    key={record.id}
                    className="flex flex-col gap-3 bg-surface p-3 hover:bg-slate-50/50 transition-colors sm:flex-row sm:items-center sm:justify-between sm:p-3.5"
                  >
                    {/* Left: Direction badge + Date + Admin */}
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${isReceived
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                      >
                        {isReceived ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span
                            className={`text-xs font-bold uppercase tracking-wide ${isReceived ? "text-emerald-700" : "text-amber-700"
                              }`}
                          >
                            {isReceived ? "Stock In (Received)" : "Stock Out (Issued)"}
                          </span>
                          <span className="text-[11px] text-muted">•</span>
                          <span className="break-words text-[11px] font-medium text-muted">
                            {formattedDate}
                          </span>
                        </div>

                        <div className="flex flex-col gap-1 text-[11px] text-muted sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
                          {record.adminEmail && (
                            <span className="inline-flex min-w-0 items-start gap-1 break-words">
                              <User size={11} className="text-slate-400" />
                              <span className="break-all sm:max-w-[180px]">{record.adminEmail}</span>
                            </span>
                          )}
                          {record.reference && (
                            <span className="break-words sm:max-w-[180px]">
                              Ref: <span className="text-ink">{record.reference}</span>
                            </span>
                          )}
                          {record.note && (
                            <span className="break-words sm:max-w-[240px] italic">
                              &ldquo;{record.note}&rdquo;
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Quantity + Resulting Stock Balance */}
                    <div className="flex w-full items-center justify-between gap-4 border-t border-slate-100 pl-0 pt-2 sm:w-auto sm:justify-end sm:border-t-0 sm:pl-0 sm:pt-0 sm:text-right">
                      <div>
                        <span className="block text-[10px] uppercase font-semibold text-muted">
                          Quantity
                        </span>
                        <span
                          className={`text-sm font-extrabold tabular-nums ${isReceived ? "text-emerald-700" : "text-amber-700"
                            }`}
                        >
                          {isZero ? "0" : isReceived ? `+${record.quantity}` : `-${record.quantity}`}
                        </span>
                      </div>

                      <div className="border-l border-border pl-4">
                        <span className="block text-[10px] uppercase font-semibold text-muted">
                          Balance
                        </span>
                        <span className="text-sm font-bold text-ink tabular-nums">
                          {record.resultingStock?.toLocaleString() ?? "—"}{" "}
                          <span className="text-[10px] font-normal text-muted">units</span>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer / Pagination */}
        <div className="flex flex-col gap-3 border-t border-border bg-surface-muted/30 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="text-xs text-muted">
            Page <span className="font-semibold text-ink">{pageIndex + 1}</span>
            {typeof totalCount === "number" && (
              <span> • {totalCount} total record{totalCount === 1 ? "" : "s"}</span>
            )}
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={pageIndex === 0 || loading}
              className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-40 sm:flex-none"
            >
              <ChevronLeft size={14} />
              <span>Previous</span>
            </button>

            <button
              type="button"
              onClick={handleNextPage}
              disabled={!hasNextPage || loading}
              className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-40 sm:flex-none"
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex flex-1 items-center justify-center rounded-control bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors sm:ml-2 sm:flex-none"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
