"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Filter,
  History,
  RefreshCw,
  Search,
  AlertCircle,
  FileText,
  FilterX,
  User,
  Trash2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { MovementRecordResponse } from "@/app/api/admin/reports/movements/route";
import { NumberedPagination } from "./NumberedPagination";
import FilterDropdown, { getFilterDropdownWidthStyle } from "./FilterDropdown";
import { readClientCache, refreshClientCache, readPageState, writePageState } from "@/lib/client-cache";

type RecordedByOption = { uid: string; name: string };
type DateFilter = "all" | "today" | "7" | "30" | "custom";

function formatUtcDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function getDateFilterParams(filter: DateFilter, customStart: string, customEnd: string) {
  if (filter === "all") return {};
  if (filter === "custom") {
    if (!customStart || !customEnd || customEnd < customStart) return null;
    return { startDate: `${customStart}T00:00:00.000Z`, endDate: `${customEnd}T23:59:59.999Z` };
  }

  const end = new Date();
  const start = new Date(end);
  if (filter === "7") start.setUTCDate(start.getUTCDate() - 6);
  if (filter === "30") start.setUTCDate(start.getUTCDate() - 29);
  return {
    startDate: `${formatUtcDate(start)}T00:00:00.000Z`,
    endDate: `${formatUtcDate(end)}T23:59:59.999Z`,
  };
}

function getMonthStart(value: string) {
  const date = value ? new Date(`${value}T00:00:00.000Z`) : new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function getCalendarDays(month: Date) {
  const firstDay = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
  const firstWeekday = firstDay.getUTCDay();
  const daysInMonth = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  const days: string[] = [];
  for (let index = 0; index < firstWeekday; index += 1) days.push("");
  for (let day = 1; day <= daysInMonth; day += 1) {
    days.push(formatUtcDate(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day))));
  }
  while (days.length % 7 !== 0) days.push("");
  return days;
}

function formatDateRangeLabel(start: string, end: string) {
  if (!start) return "Select date range";
  if (!end) return `Start: ${start}`;
  return `${start} → ${end}`;
}

export function MovementHistoryTable() {
  const savedState = readPageState<{ typeFilter: string; searchTerm: string; recordedBy: string; dateFilter: DateFilter; customStartDate: string; customEndDate: string; appliedDateFilter?: DateFilter; appliedCustomStartDate?: string; appliedCustomEndDate?: string; pageSize: number; pageIndex: number; cursorHistory: (string | null)[] }>("movements:state");
  const [items, setItems] = useState<MovementRecordResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [typeFilter, setTypeFilter] = useState(savedState?.typeFilter ?? "all");
  const [searchTerm, setSearchTerm] = useState(savedState?.searchTerm ?? "");
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(savedState?.searchTerm ?? "");
  const [recordedBy, setRecordedBy] = useState(
    savedState?.recordedBy && !savedState.recordedBy.includes("@") ? savedState.recordedBy : ""
  );
  // Treat older saved state without an applied filter as All History so the
  // new default never silently narrows the report on first load.
  const [dateFilter, setDateFilter] = useState<DateFilter>(savedState?.appliedDateFilter ?? "all");
  const [customStartDate, setCustomStartDate] = useState(savedState?.customStartDate ?? "");
  const [customEndDate, setCustomEndDate] = useState(savedState?.customEndDate ?? "");
  const [appliedDateFilter, setAppliedDateFilter] = useState<DateFilter>(savedState?.appliedDateFilter ?? "all");
  const [appliedCustomStartDate, setAppliedCustomStartDate] = useState(savedState?.appliedCustomStartDate ?? savedState?.customStartDate ?? "");
  const [appliedCustomEndDate, setAppliedCustomEndDate] = useState(savedState?.appliedCustomEndDate ?? savedState?.customEndDate ?? "");
  const [customDateError, setCustomDateError] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => getMonthStart(savedState?.customStartDate ?? ""));
  const calendarDays = getCalendarDays(calendarMonth);
  const [recordedByOptions, setRecordedByOptions] = useState<RecordedByOption[]>([]);
  const requestIdRef = useRef(0);

  // Server-side cursor pagination (10, 20, 50 records per page)
  const [pageSize, setPageSize] = useState(savedState?.pageSize ?? 10);
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>(savedState?.cursorHistory ?? [null]);
  const [pageIndex, setPageIndex] = useState(savedState?.pageIndex ?? 0);
  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
    typeFilter !== "all" ||
    recordedBy ||
    dateFilter !== "all" ||
    appliedDateFilter !== "all" ||
    customStartDate ||
    customEndDate ||
    appliedCustomStartDate ||
    appliedCustomEndDate
  );
  const [hasNextPage, setHasNextPage] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState<number | undefined>(undefined);

  const currentCursor = cursorHistory[pageIndex] || null;

  useEffect(() => {
    let cancelled = false;
    const loadRecordedByOptions = async () => {
      try {
        const cacheKey = "reports:users";
        const cached = readClientCache<{ users?: RecordedByOption[] }>(cacheKey);
        const data = cached?.value ?? await refreshClientCache(cacheKey, async () => {
          const response = await fetch("/api/admin/reports/users", { credentials: "include", cache: "no-store" });
          if (!response.ok) throw new Error("Unable to load report users.");
          return response.json();
        }, 60_000, 300_000);
        if (!cancelled && Array.isArray(data.users)) {
          setRecordedByOptions(data.users);
        }
      } catch {
        // Reports remain usable if the current role cannot list user profiles.
      }
    };
    void loadRecordedByOptions();
    return () => { cancelled = true; };
  }, []);

  const loadMovements = useCallback(
    async (cursor: string | null, overrideLimit?: number) => {
      const requestId = ++requestIdRef.current;
      setError(null);

      try {
        const limitToUse = overrideLimit ?? pageSize;
        const dateParams = getDateFilterParams(appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate);
        const params = new URLSearchParams();
        params.set("limit", String(limitToUse));
        if (cursor) params.set("cursor", cursor);
        if (typeFilter !== "all") params.set("type", typeFilter);
        if (debouncedSearchTerm.trim()) params.set("search", debouncedSearchTerm.trim());
        if (recordedBy) params.set(recordedBy.includes("@") ? "recordedBy" : "recordedByUid", recordedBy);
        if (dateParams?.startDate && dateParams.endDate) {
          params.set("startDate", dateParams.startDate);
          params.set("endDate", dateParams.endDate);
        }

        const cacheKey = `movements:page:${params.toString()}`;
        const cached = readClientCache<{ items?: MovementRecordResponse[]; hasNextPage?: boolean; nextCursor?: string | null; totalCount?: number }>(cacheKey);
        if (cached) {
          setItems(cached.value.items || []);
          setHasNextPage(Boolean(cached.value.hasNextPage));
          setNextCursor(cached.value.nextCursor || null);
          if (typeof cached.value.totalCount === "number") setTotalCount(cached.value.totalCount);
          setLoading(false);
          if (!cached.stale) return;
        } else {
          setLoading(true);
        }
        const data = await refreshClientCache(cacheKey, async () => {
          const res = await fetch(`/api/admin/reports/movements?${params.toString()}`);
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `Error ${res.status}: Failed to load movement ledger.`);
          }
          return res.json();
        }, 15_000, 60_000);
        if (requestId !== requestIdRef.current) return;
        setItems(data.items || []);
        setHasNextPage(Boolean(data.hasNextPage));
        setNextCursor(data.nextCursor || null);
        if (typeof data.totalCount === "number") {
          setTotalCount(data.totalCount);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load movement ledger.");
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [typeFilter, debouncedSearchTerm, recordedBy, appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate, pageSize]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearchTerm(searchTerm), 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  // Whenever filters change, reset pagination stack to page 0
  useEffect(() => {
    setCursorHistory([null]);
    setPageIndex(0);
    loadMovements(null);
  }, [typeFilter, debouncedSearchTerm, recordedBy, appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate, loadMovements]);
  useEffect(() => {
    writePageState("movements:state", { typeFilter, searchTerm, recordedBy, dateFilter, customStartDate, customEndDate, appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate, pageSize, pageIndex, cursorHistory });
  }, [typeFilter, searchTerm, recordedBy, dateFilter, customStartDate, customEndDate, appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate, pageSize, pageIndex, cursorHistory]);

  const handleSelectPage = async (targetPage: number) => {
    const targetIdx = targetPage - 1;
    if (targetIdx === pageIndex || targetIdx < 0 || loading) return;

    const targetCursor = cursorHistory[targetIdx];
    if (targetIdx === 0 || targetCursor !== undefined) {
      setPageIndex(targetIdx);
      loadMovements(targetCursor);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      let currentKnownIdx = cursorHistory.length - 1;
      let activeCursor = cursorHistory[currentKnownIdx];
      const updatedHistory = [...cursorHistory];

      while (currentKnownIdx < targetIdx) {
        const params = new URLSearchParams();
        params.set("limit", String(pageSize));
        if (activeCursor) params.set("cursor", activeCursor);
        if (typeFilter !== "all") params.set("type", typeFilter);
        if (debouncedSearchTerm.trim()) params.set("search", debouncedSearchTerm.trim());
        if (recordedBy) params.set(recordedBy.includes("@") ? "recordedBy" : "recordedByUid", recordedBy);
        const dateParams = getDateFilterParams(appliedDateFilter, appliedCustomStartDate, appliedCustomEndDate);
        if (dateParams?.startDate && dateParams.endDate) {
          params.set("startDate", dateParams.startDate);
          params.set("endDate", dateParams.endDate);
        }

        const res = await fetch(`/api/admin/reports/movements?${params.toString()}`);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || `HTTP ${res.status}: Failed resolving page ${currentKnownIdx + 2}.`);
        }

        const data = await res.json();
        const nextDocCursor = data.nextCursor || null;
        currentKnownIdx++;
        updatedHistory[currentKnownIdx] = nextDocCursor;
        activeCursor = nextDocCursor;

        if (!data.hasNextPage && currentKnownIdx < targetIdx) {
          break;
        }
      }

      setCursorHistory(updatedHistory);
      const actualTargetIdx = Math.min(targetIdx, currentKnownIdx);
      setPageIndex(actualTargetIdx);
      loadMovements(updatedHistory[actualTargetIdx]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to navigate to target page.");
      setLoading(false);
    }
  };

  function handleNext() {
    if (!hasNextPage || !nextCursor || loading) return;
    const nextIdx = pageIndex + 1;
    const newHistory = [...cursorHistory];
    newHistory[nextIdx] = nextCursor;
    setCursorHistory(newHistory);
    setPageIndex(nextIdx);
    loadMovements(nextCursor);
  }

  function handlePrev() {
    if (pageIndex === 0 || loading) return;
    const prevIdx = pageIndex - 1;
    const prevCursor = cursorHistory[prevIdx] || null;
    setPageIndex(prevIdx);
    loadMovements(prevCursor);
  }

  function handlePageSizeChange(newPageSize: number) {
    if (newPageSize === pageSize) return;
    setPageSize(newPageSize);
    setCursorHistory([null]);
    setPageIndex(0);
    loadMovements(null, newPageSize);
  }

  function handleDateFilterChange(nextFilter: DateFilter) {
    setDateFilter(nextFilter);
    setCustomDateError(null);
    if (nextFilter === "custom") {
      setCalendarMonth(getMonthStart(customStartDate));
      setCalendarOpen(true);
      return;
    }
    setCalendarOpen(false);
    setAppliedDateFilter(nextFilter);
    setAppliedCustomStartDate("");
    setAppliedCustomEndDate("");
  }

  function handleCalendarDateSelect(value: string) {
    if (!customStartDate || customEndDate) {
      setCustomStartDate(value);
      setCustomEndDate("");
      setCustomDateError(null);
      return;
    }

    if (value < customStartDate) {
      setCustomStartDate(value);
      setCustomDateError(null);
      return;
    }

    setCustomEndDate(value);
    setCustomDateError(null);
    setAppliedDateFilter("custom");
    setAppliedCustomStartDate(customStartDate);
    setAppliedCustomEndDate(value);
    setCalendarOpen(false);
  }

  function handleClearFilters() {
    setSearchTerm("");
    setTypeFilter("all");
    setRecordedBy("");
    setDateFilter("all");
    setCustomStartDate("");
    setCustomEndDate("");
    setAppliedDateFilter("all");
    setAppliedCustomStartDate("");
    setAppliedCustomEndDate("");
    setCustomDateError(null);
    setCalendarOpen(false);
    setCalendarMonth(getMonthStart(""));
    setCursorHistory([null]);
    setPageIndex(0);
  }

  return (
    <div className="relative overflow-visible rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Header and Controls */}
      <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <History className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#142B4A]">
                Stock Movement Ledger
              </h2>
              <p className="text-xs text-slate-500">
                Audited Stock In & Stock Out transactions • 10 records per page cursor query
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => loadMovements(currentCursor)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition shadow-sm self-start md:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Reload</span>
          </button>
        </div>

        {/* Filter Toolbar */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-start lg:gap-3">
          {/* Search */}
          <div className="relative lg:flex-1 lg:min-w-[280px] lg:max-w-[320px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search product / reference..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#3478F6]"
            />
          </div>

          {/* Type Filter */}
          <div
            className="relative w-full transition-[width] duration-150 lg:w-[160px] lg:[width:var(--filter-dropdown-width,160px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(160, "Movement", typeFilter !== "all" ? (
              typeFilter === "received" ? "Stock In (Received)" : typeFilter === "issued" ? "Stock Out (Issued)" : "Catalog Events / Deletions"
            ) : "")}
          >
            <FilterDropdown
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: "received", label: "Stock In (Received)" },
                { value: "issued", label: "Stock Out (Issued)" },
                { value: "catalog", label: "Catalog Events / Deletions" },
              ]}
              allLabel="All Movements"
              allValue="all"
              selectedPrefix="Movement"
              allowSelectedOverflow
              ariaLabel="Filter by movement type"
              leadingIcon={<Filter className="h-4 w-4" />}
            />
          </div>

          {/* Recorded By Filter */}
          <div
            className="relative w-full transition-[width] duration-150 lg:w-[125px] lg:[width:var(--filter-dropdown-width,125px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(125, "User", recordedByOptions.find((user) => user.uid === recordedBy)?.name ?? "")}
          >
            <FilterDropdown
              value={recordedBy}
              onChange={setRecordedBy}
              options={recordedByOptions.map((user) => ({ value: user.uid, label: user.name }))}
              allLabel="All Users"
              selectedPrefix="User"
              allowSelectedOverflow
              ariaLabel="Filter by recorded by user"
              leadingIcon={<User className="h-4 w-4" />}
            />
          </div>

          {/* Date Filter */}
          <div
            className="relative min-w-0 w-full transition-[width] duration-150 lg:w-[135px] lg:[width:var(--filter-dropdown-width,135px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(135, "History", dateFilter !== "all"
              ? (dateFilter === "today" ? "Today" : dateFilter === "7" ? "Last 7 Days" : dateFilter === "30" ? "Last 30 Days" : "Custom Dates")
              : "")}
          >
            <FilterDropdown
              value={dateFilter}
              onChange={(value) => handleDateFilterChange(value as DateFilter)}
              options={[
                { value: "today", label: "Today" },
                { value: "7", label: "Last 7 Days" },
                { value: "30", label: "Last 30 Days" },
                { value: "custom", label: "Custom Dates" },
              ]}
              allLabel="All History"
              allValue="all"
              selectedPrefix="History"
              allowSelectedOverflow
              ariaLabel="Filter by date"
              leadingIcon={<CalendarDays className="h-4 w-4" />}
            />
            {dateFilter === "custom" && (
              <div className="relative mt-1.5">
                <button
                  type="button"
                  onClick={() => setCalendarOpen((open) => !open)}
                  aria-haspopup="dialog"
                  aria-expanded={calendarOpen}
                  className="h-9 w-full truncate rounded-lg border border-slate-200 bg-white px-3 text-left text-[11px] text-slate-700 transition hover:border-[#3478F6] focus:outline-none focus:ring-1 focus:ring-[#3478F6]"
                >
                  {formatDateRangeLabel(customStartDate, customEndDate)}
                </button>
                {calendarOpen && (
                  <div role="dialog" aria-label="Select custom date range" className="absolute left-0 top-[calc(100%+0.5rem)] z-50 w-[280px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                    <div className="mb-3 flex items-center justify-between">
                      <button type="button" aria-label="Previous month" onClick={() => setCalendarMonth((month) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)))} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#142B4A]"><ChevronLeft className="h-4 w-4" /></button>
                      <p className="text-xs font-bold text-[#142B4A]">{calendarMonth.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</p>
                      <button type="button" aria-label="Next month" onClick={() => setCalendarMonth((month) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1)))} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#142B4A]"><ChevronRight className="h-4 w-4" /></button>
                    </div>
                    <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold uppercase text-slate-400">
                      {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => <span key={day}>{day}</span>)}
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {calendarDays.map((day, index) => {
                        const isStart = day === customStartDate;
                        const isEnd = day === customEndDate;
                        const inRange = Boolean(day && customStartDate && customEndDate && day > customStartDate && day < customEndDate);
                        return day ? (
                          <button key={day} type="button" onClick={() => handleCalendarDateSelect(day)} className={`h-8 rounded-md text-xs transition ${isStart || isEnd ? "bg-[#142B4A] font-bold text-white" : inRange ? "bg-blue-50 text-[#142B4A]" : "text-slate-700 hover:bg-slate-100"}`} aria-pressed={isStart || isEnd}>
                            {Number(day.slice(-2))}
                          </button>
                        ) : <span key={`empty-${index}`} className="h-8" />;
                      })}
                    </div>
                    <p className="mt-3 text-[10px] text-slate-500">Select a start date, then an end date.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Clear Filters */}
          {hasActiveFilters && (
            <div className="flex items-center justify-start gap-2">
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-[#142B4A]"
              >
                <FilterX className="h-3.5 w-3.5" />
                <span>Clear Filters</span>
              </button>
            </div>
          )}
        </div>
        {customDateError && <p className="mt-2 text-xs font-medium text-rose-600">{customDateError}</p>}
      </div>

      {/* Content / Table */}
      {loading ? (
        <div className="p-6 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-12 w-full animate-pulse rounded-lg bg-slate-100"
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-8 text-center bg-red-50/40">
          <AlertCircle className="h-8 w-8 text-red-500 mx-auto mb-2" />
          <p className="text-sm font-semibold text-red-800">{error}</p>
          <button
            type="button"
            onClick={() => loadMovements(currentCursor)}
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition shadow-sm"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center text-slate-500">
          <FileText className="h-12 w-12 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700">No movement history found</p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
            {searchTerm || typeFilter !== "all" || recordedBy || dateFilter !== "all"
              ? "No records match your selected filters. Try broadening your criteria."
              : "Perform Stock In or Stock Out actions from the Inventory page to create immutable ledger entries."}
          </p>
        </div>
      ) : (
        <div className="min-w-0 max-w-full">
          {/* Mobile & Tablet Layout: Responsive Cards (< 1024px) */}
          <div className="lg:hidden divide-y divide-slate-100">
            {items.map((row) => {
              const typeLower = (row.movementType || "").toLowerCase();
              const refLower = (row.reference || "").toLowerCase();

              const isDelete =
                typeLower.includes("delete") ||
                refLower.includes("delete") ||
                row.reference === "Catalog Delete";

              const isCatalogEdit =
                typeLower === "product_updated" ||
                refLower.includes("edit");

              const isExplicitIn =
                !isDelete &&
                !isCatalogEdit &&
                (typeLower === "received" ||
                  typeLower === "variant_added" ||
                  typeLower === "product_created" ||
                  typeLower === "initial_stock" ||
                  typeLower.includes("in") ||
                  typeLower.includes("initial") ||
                  typeLower.includes("opening") ||
                  typeLower.includes("create"));

              const isExplicitOut =
                !isDelete &&
                !isCatalogEdit &&
                (typeLower === "issued" ||
                  typeLower.includes("out") ||
                  typeLower.includes("sale") ||
                  typeLower.includes("dispatch"));

              const isReceived =
                !isDelete &&
                !isCatalogEdit &&
                (isExplicitIn ||
                  (row.delta !== undefined && row.delta > 0) ||
                  (!isExplicitOut && (row.delta ?? 0) >= 0));

              const isZero = row.quantity === 0 || (row.delta === 0 && row.quantity === 0);

              const formattedDate = row.timestamp
                ? new Date(row.timestamp).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "—";

              return (
                <div
                  key={`mobile-movement-${row.id}`}
                  className="p-3.5 sm:p-4 space-y-2.5 bg-white hover:bg-slate-50/60 transition"
                >
                  {/* Card Header: Type Badge, Quantity, Timestamp */}
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      {isDelete ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                          <Trash2 className="h-3 w-3" />
                          <span>{typeLower === "variant_deleted" ? "Variant Deleted" : "Product Deleted"}</span>
                        </span>
                      ) : isCatalogEdit ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          <RefreshCw className="h-3 w-3" />
                          <span>Catalog Edit</span>
                        </span>
                      ) : isReceived ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <ArrowDownLeft className="h-3 w-3" />
                          <span>Stock In</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          <ArrowUpRight className="h-3 w-3" />
                          <span>Stock Out</span>
                        </span>
                      )}

                      {/* Quantity Delta */}
                      <span className="text-xs font-bold tabular-nums">
                        {isDelete ? (
                          row.quantity > 0 ? (
                            <span className="text-rose-600">
                              -{row.quantity.toLocaleString()} <span className="text-[10px] text-rose-500 font-normal">retired</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 font-medium">0</span>
                          )
                        ) : isCatalogEdit ? (
                          <span className="text-slate-400 font-medium">—</span>
                        ) : (
                          <span className={isReceived ? "text-emerald-700 font-extrabold" : "text-amber-700 font-extrabold"}>
                            {isZero ? "0" : `${isReceived ? "+" : "-"}${row.quantity.toLocaleString()} units`}
                          </span>
                        )}
                      </span>
                    </div>

                    <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                      {formattedDate}
                    </span>
                  </div>

                  {/* Product Name & Variant */}
                  <div>
                    <h4 className="font-bold text-xs sm:text-sm text-[#142B4A] line-clamp-1">
                      {row.productName}
                    </h4>
                    <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-0.5">
                      <span className="font-semibold text-slate-800">{row.finish || "—"}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-600">{row.size || "—"}</span>
                      {row.sku && (
                        <>
                          <span className="text-slate-300">•</span>
                          <span className="font-mono text-[10px] text-slate-500">SKU: {row.sku}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Stock Transition Details */}
                  <div className="flex items-center justify-between text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-100 flex-wrap gap-2">
                    <div className="text-[11px]">
                      <span className="text-slate-500">Stock Change: </span>
                      <span className="font-mono font-medium text-slate-700">
                        {row.previousStock ?? 0}
                      </span>
                      <span className="text-slate-400 mx-1.5">&rarr;</span>
                      <span className="font-mono font-bold text-[#142B4A]">
                        {isDelete ? 0 : (row.resultingStock ?? "—")}
                      </span>
                    </div>
                    {row.sellingAmount !== undefined && (
                      <div className="text-[11px] text-right">
                        <span className="block text-slate-500">Buying Price / Per Unit: {row.buyingPricePerUnit === undefined ? "—" : `₹${row.buyingPricePerUnit.toFixed(2)}`}</span>
                        <span className="text-slate-500">Selling Price / Per Unit: </span>
                        <span className="font-semibold text-amber-700">{row.sellingPricePerUnit === undefined ? "—" : `₹${row.sellingPricePerUnit.toFixed(2)}`}</span>
                      </div>
                    )}

                  </div>

                  {/* Reference / Note */}
                  {(row.reference || row.note) && (
                    <div className="text-[11px] text-slate-600 space-y-0.5">
                      {row.reference && (
                        <div className="font-medium text-slate-700">
                          Ref: <span className="font-semibold text-slate-900">{row.reference}</span>
                        </div>
                      )}
                      {row.note && (
                        <div className="text-slate-500 italic">
                          &ldquo;{row.note}&rdquo;
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Layout: Table (>= 1024px) */}
          <div className="hidden lg:block overflow-x-auto max-w-full">
            <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/75 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">User / Date &amp; Time</th>
                <th className="px-4 py-3">Product Name</th>
                <th className="px-4 py-3">Variant (Finish / Size)</th>
                <th className="px-4 py-3">Movement</th>
                <th className="px-4 py-3 text-right">Quantity</th>
                <th className="px-4 py-3 text-right">Buying Price (₹)</th>
                <th className="px-4 py-3 text-right">Selling Price (₹) / Per Unit</th>
                <th className="px-4 py-3 text-right">Stock (Prev &rarr; New)</th>
                <th className="px-4 py-3">Reference / Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {items.map((row) => {
                const typeLower = (row.movementType || "").toLowerCase();
                const refLower = (row.reference || "").toLowerCase();

                const isDelete =
                  typeLower.includes("delete") ||
                  refLower.includes("delete") ||
                  row.reference === "Catalog Delete";

                const isCatalogEdit =
                  typeLower === "product_updated" ||
                  refLower.includes("edit");

                const isExplicitIn =
                  !isDelete &&
                  !isCatalogEdit &&
                  (typeLower === "received" ||
                    typeLower === "variant_added" ||
                    typeLower === "product_created" ||
                    typeLower === "initial_stock" ||
                    typeLower.includes("in") ||
                    typeLower.includes("initial") ||
                    typeLower.includes("opening") ||
                    typeLower.includes("create"));

                const isExplicitOut =
                  !isDelete &&
                  !isCatalogEdit &&
                  (typeLower === "issued" ||
                    typeLower.includes("out") ||
                    typeLower.includes("sale") ||
                    typeLower.includes("dispatch"));

                const isReceived =
                  !isDelete &&
                  !isCatalogEdit &&
                  (isExplicitIn ||
                    (row.delta !== undefined && row.delta > 0) ||
                    (!isExplicitOut && (row.delta ?? 0) >= 0));

                const isZero = row.quantity === 0 || (row.delta === 0 && row.quantity === 0);

                const formattedDate = row.timestamp
                  ? new Date(row.timestamp).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                  : "—";

                return (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50/70 transition-colors"
                  >
                    {/* User / Date & Time */}
                    <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                      <span className="flex items-start gap-1.5">
                        <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="min-w-0">
                          <span className="block max-w-[130px] truncate text-[11px] font-semibold text-slate-700" title={row.adminEmail || undefined}>
                            {row.adminEmail ? row.adminEmail.split("@")[0] : "—"}
                          </span>
                          <span className="mt-0.5 block text-[10px] font-mono text-slate-400">
                            {formattedDate}
                          </span>
                        </span>
                      </span>
                    </td>

                    {/* Product */}
                    <td className="px-4 py-3 font-semibold text-[#142B4A]">
                      {row.productName}
                    </td>

                    {/* Finish & Size */}
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-slate-800">
                          {row.finish}
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-600">{row.size}</span>
                      </span>
                    </td>

                    {/* Movement Type */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      {isDelete ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                          <Trash2 className="h-3 w-3" />
                          <span>{typeLower === "variant_deleted" ? "Variant Deleted" : "Product Deleted"}</span>
                        </span>
                      ) : isCatalogEdit ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          <RefreshCw className="h-3 w-3" />
                          <span>Catalog Edit</span>
                        </span>
                      ) : isReceived ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <ArrowDownLeft className="h-3 w-3" />
                          <span>Stock In</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          <ArrowUpRight className="h-3 w-3" />
                          <span>Stock Out</span>
                        </span>
                      )}
                    </td>

                    {/* Quantity */}
                    <td className="px-4 py-3 text-right font-bold tabular-nums">
                      {isDelete ? (
                        row.quantity > 0 ? (
                          <span className="text-rose-600">
                            -{row.quantity.toLocaleString()} <span className="text-[10px] text-rose-500 font-normal">retired</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 font-medium">0</span>
                        )
                      ) : isCatalogEdit ? (
                        <span className="text-slate-400 font-medium">—</span>
                      ) : (
                        <span className={isReceived ? "text-emerald-600" : "text-amber-600"}>
                          {isZero ? "0" : `${isReceived ? "+" : "-"}${row.quantity.toLocaleString()}`}
                        </span>
                      )}
                    </td>

                    {/* Buying Price */}
                    <td className="px-4 py-3 text-right tabular-nums">
                      {row.buyingPricePerUnit === undefined ? "—" : `₹${row.buyingPricePerUnit.toFixed(2)}`}
                    </td>

                    {/* Selling Price per Unit */}
                    <td className="px-4 py-3 text-right tabular-nums">
                      {row.sellingPricePerUnit === undefined ? "—" : `₹${row.sellingPricePerUnit.toFixed(2)}`}
                    </td>

                    {/* Previous -> Resulting */}
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600 font-mono text-[11px]">
                      {isDelete ? (
                        <>
                          <span>{row.previousStock ?? 0}</span>
                          <span className="text-slate-400 mx-1">&rarr;</span>
                          <span className="font-bold text-rose-700">0</span>
                        </>
                      ) : isCatalogEdit ? (
                        <>
                          <span>{row.previousStock ?? "—"}</span>
                          <span className="text-slate-400 mx-1">&rarr;</span>
                          <span className="font-bold text-[#142B4A]">
                            {row.resultingStock ?? "—"}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>{row.previousStock}</span>
                          <span className="text-slate-400 mx-1">&rarr;</span>
                          <span className="font-bold text-[#142B4A]">
                            {row.resultingStock}
                          </span>
                        </>
                      )}
                    </td>

                    {/* Reference / Note */}
                    <td className="px-4 py-3 max-w-[180px] truncate text-slate-600">
                      {row.reference || row.note ? (
                        <div title={`${row.reference} ${row.note}`.trim()}>
                          {row.reference && (
                            <span className="font-semibold text-slate-800 block truncate">
                              Ref: {row.reference}
                            </span>
                          )}
                          {row.note && (
                            <span className="text-[11px] text-slate-500 italic block truncate">
                              "{row.note}"
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>

                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    )}

      {/* Numbered Pagination Bar */}
      {!loading && !error && items.length > 0 && (
        <NumberedPagination
          currentPage={pageIndex + 1}
          totalRecords={totalCount}
          itemsPerPage={pageSize}
          currentCount={items.length}
          hasNextPage={hasNextPage}
          hasPrevPage={pageIndex > 0}
          onPageChange={handleSelectPage}
          onNext={handleNext}
          onPrev={handlePrev}
          onPageSizeChange={handlePageSizeChange}
          pageSizeOptions={[10, 20, 50]}
          disabled={loading}
          itemLabel="transactions"
        />
      )}
    </div>
  );
}
