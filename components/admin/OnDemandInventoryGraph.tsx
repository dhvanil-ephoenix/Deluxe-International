"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  TrendingUp,
  AlertCircle,
  Clock,
  ArrowDownLeft,
  ArrowUpRight,
  History,
  Calendar,
  RotateCcw,
} from "lucide-react";
import FilterDropdown from "./FilterDropdown";

export type DateRangePreset =
  | "today"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "last_month"
  | "this_year"
  | "custom";

type ChartPayload = {
  type: "movement_trend" | "snapshot_summary";
  data: Array<{
    rawDate?: string;
    date?: string;
    stockIn?: number;
    stockOut?: number;
    count?: number;
    metric?: string;
    value?: number;
  }>;
  summary: {
    totalMovementDocsSampled?: number;
    hasMovements?: boolean;
    message?: string;
  };
};

/**
 * Calculates start and end YYYY-MM-DD date strings for each preset in local browser time.
 */
function getDateRangeFromPreset(preset: DateRangePreset): { startDate: string; endDate: string } {
  const now = new Date();
  const formatYMD = (d: Date) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const todayStr = formatYMD(now);

  switch (preset) {
    case "today": {
      return { startDate: todayStr, endDate: todayStr };
    }
    case "last_7_days": {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      return { startDate: formatYMD(start), endDate: todayStr };
    }
    case "last_30_days": {
      const start = new Date(now);
      start.setDate(now.getDate() - 29);
      return { startDate: formatYMD(start), endDate: todayStr };
    }
    case "this_month": {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { startDate: formatYMD(start), endDate: todayStr };
    }
    case "last_month": {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return { startDate: formatYMD(start), endDate: formatYMD(end) };
    }
    case "this_year": {
      const start = new Date(now.getFullYear(), 0, 1);
      return { startDate: formatYMD(start), endDate: todayStr };
    }
    case "custom":
    default: {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      return { startDate: formatYMD(start), endDate: todayStr };
    }
  }
}

export function OnDemandInventoryGraph() {
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filter state
  const [selectedPeriod, setSelectedPeriod] = useState<DateRangePreset>("last_7_days");
  const [customStartDate, setCustomStartDate] = useState<string>("");
  const [customEndDate, setCustomEndDate] = useState<string>("");
  const [dateValidationError, setDateValidationError] = useState<string | null>(null);

  // Cached chart payload
  const [chartData, setChartData] = useState<ChartPayload | null>(null);

  // Active query range tracker for display
  const [activeDateLabel, setActiveDateLabel] = useState<string>("Last 7 Days");

  const fetchChartData = useCallback(
    async (
      preset: DateRangePreset,
      customStart?: string,
      customEnd?: string
    ) => {
      let start = "";
      let end = "";
      let label = "";

      if (preset === "custom") {
        if (!customStart || !customEnd) return;
        if (customStart > customEnd) {
          setDateValidationError("Start date cannot be later than end date.");
          return;
        }
        setDateValidationError(null);
        start = customStart;
        end = customEnd;
        label = `${customStart} to ${customEnd}`;
      } else {
        setDateValidationError(null);
        const range = getDateRangeFromPreset(preset);
        start = range.startDate;
        end = range.endDate;

        switch (preset) {
          case "today":
            label = "Today";
            break;
          case "last_7_days":
            label = "Last 7 Days";
            break;
          case "last_30_days":
            label = "Last 30 Days";
            break;
          case "this_month":
            label = "This Month";
            break;
          case "last_month":
            label = "Last Month";
            break;
          case "this_year":
            label = "This Year";
            break;
          default:
            label = "Custom";
        }
      }

      setLoading(true);
      setError(null);
      setActiveDateLabel(label);

      try {
        const params = new URLSearchParams();
        if (start) params.set("startDate", start);
        if (end) params.set("endDate", end);

        const res = await fetch(`/api/admin/reports/chart?${params.toString()}`);
        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          throw new Error(json.error || `Error ${res.status}: Failed to load chart data.`);
        }
        const data: ChartPayload = await res.json();
        setChartData(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load report analytics.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Do not fetch on mount: graphs are hidden by default to save requests.
  // Data is fetched on-demand when the user clicks "Show Graph".

  // Handle dropdown selection changes
  const handlePeriodChange = (preset: DateRangePreset) => {
    setSelectedPeriod(preset);
    if (preset === "custom") {
      // Initialize custom date pickers with the current range if not already set
      if (!customStartDate || !customEndDate) {
        const range = getDateRangeFromPreset("last_7_days");
        setCustomStartDate(range.startDate);
        setCustomEndDate(range.endDate);
      }
    } else {
      setDateValidationError(null);
      fetchChartData(preset);
    }
  };

  // Handle custom date updates
  const handleCustomDateChange = (newStart: string, newEnd: string) => {
    setCustomStartDate(newStart);
    setCustomEndDate(newEnd);

    if (newStart && newEnd) {
      if (newStart > newEnd) {
        setDateValidationError("Start date cannot be later than end date.");
      } else {
        setDateValidationError(null);
        fetchChartData("custom", newStart, newEnd);
      }
    }
  };

  // Reset to predefined period (Last 7 Days)
  const handleReset = () => {
    setSelectedPeriod("last_7_days");
    setDateValidationError(null);
    fetchChartData("last_7_days");
  };

  // Toggle graph visibility
  function toggleOpen() {
    setIsOpen((prev) => {
      const next = !prev;
      // Fetch on-demand only when opening if data hasn't been loaded yet
      if (next && !chartData && !loading) {
        if (selectedPeriod === "custom" && customStartDate && customEndDate) {
          fetchChartData("custom", customStartDate, customEndDate);
        } else {
          fetchChartData(selectedPeriod);
        }
      }
      return next;
    });
  }

  // Summary stats calculated from chart payload
  const totalStockIn = useMemo(() => {
    if (chartData?.type !== "movement_trend") return 0;
    return chartData.data.reduce((sum, item) => sum + (item.stockIn || 0), 0);
  }, [chartData]);

  const totalStockOut = useMemo(() => {
    if (chartData?.type !== "movement_trend") return 0;
    return chartData.data.reduce((sum, item) => sum + (item.stockOut || 0), 0);
  }, [chartData]);

  const netMovement = totalStockIn - totalStockOut;

  const sampledRecords =
    chartData?.summary?.totalMovementDocsSampled ??
    (chartData?.type === "movement_trend"
      ? chartData.data.reduce((sum, item) => sum + (item.count || 0), 0)
      : chartData?.data.length ?? 0);

  return (
    <div className="rounded-card border border-border bg-surface shadow-card overflow-hidden transition-all min-w-0 max-w-full">
      {/* Header Bar */}
      <div className="p-3.5 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border bg-slate-50/50 min-w-0">
        <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-control bg-blue-50 text-primary">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-ink truncate">
              Stock In / Stock Out Graph
            </h2>
            <p className="text-[11px] sm:text-xs text-muted line-clamp-1 sm:line-clamp-none">
              Side-by-side transaction volume trends by date • {activeDateLabel}
            </p>
          </div>
        </div>

        {/* Top-Right Dropdown & Action Controls */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-start md:justify-end shrink-0">
          {/* Dropdown Filter */}
          {isOpen && (
            <div className="relative min-w-[140px] xs:min-w-[150px]">
              <FilterDropdown
                value={selectedPeriod}
                onChange={(value) => handlePeriodChange(value as DateRangePreset)}
                options={[
                  { value: "today", label: "Today" },
                  { value: "last_7_days", label: "Last 7 Days" },
                  { value: "last_30_days", label: "Last 30 Days" },
                  { value: "this_month", label: "This Month" },
                  { value: "last_month", label: "Last Month" },
                  { value: "this_year", label: "This Year" },
                  { value: "custom", label: "Custom Date Range" },
                ]}
                includeAllOption={false}
                ariaLabel="Filter graph date period"
                triggerClassName="font-semibold"
              />
            </div>
          )}

          {/* Refresh Button */}
          {isOpen && (
            <button
              type="button"
              onClick={() => {
                if (selectedPeriod === "custom") {
                  fetchChartData("custom", customStartDate, customEndDate);
                } else {
                  fetchChartData(selectedPeriod);
                }
              }}
              disabled={loading}
              title="Refresh graph data"
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-ink bg-white border border-border rounded-control hover:bg-page disabled:opacity-50 transition shadow-2xs min-h-[36px] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}

          {/* Toggle Show / Hide Graph */}
          <button
            type="button"
            onClick={toggleOpen}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-control shadow-2xs transition min-h-[36px] cursor-pointer ${
              isOpen
                ? "bg-slate-100 text-slate-700 hover:bg-slate-200"
                : "bg-primary text-white hover:bg-primary-hover"
            }`}
          >
            {isOpen ? (
              <>
                <span>Hide Graph</span>
                <ChevronUp className="h-4 w-4" />
              </>
            ) : (
              <>
                <TrendingUp className="h-4 w-4" />
                <span>Show Graph</span>
                <ChevronDown className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Custom Date Range Picker Bar (visible only when graph is open and Custom Date Range is selected) */}
      {isOpen && selectedPeriod === "custom" && (
        <div className="border-b border-border bg-slate-50/75 px-3.5 sm:px-5 py-3 transition animate-in fade-in duration-150">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Calendar className="h-4 w-4 text-primary" />
                <span>Custom Range:</span>
              </span>

              {/* Start Date */}
              <div className="flex items-center gap-1.5">
                <label htmlFor="custom-start-date" className="text-[11px] font-medium text-muted">
                  From
                </label>
                <input
                  id="custom-start-date"
                  type="date"
                  value={customStartDate}
                  onChange={(e) => handleCustomDateChange(e.target.value, customEndDate)}
                  max={customEndDate || undefined}
                  className="h-8 sm:h-9 rounded-control border border-border bg-white px-2.5 text-xs text-ink focus:border-primary focus:outline-none shadow-2xs"
                />
              </div>

              {/* End Date */}
              <div className="flex items-center gap-1.5">
                <label htmlFor="custom-end-date" className="text-[11px] font-medium text-muted">
                  To
                </label>
                <input
                  id="custom-end-date"
                  type="date"
                  value={customEndDate}
                  onChange={(e) => handleCustomDateChange(customStartDate, e.target.value)}
                  min={customStartDate || undefined}
                  className="h-8 sm:h-9 rounded-control border border-border bg-white px-2.5 text-xs text-ink focus:border-primary focus:outline-none shadow-2xs"
                />
              </div>

              {/* Reset to Default */}
              <button
                type="button"
                onClick={handleReset}
                title="Reset to Last 7 Days"
                className="inline-flex h-8 sm:h-9 items-center gap-1.5 px-3 text-xs font-semibold text-slate-600 hover:text-ink bg-white hover:bg-slate-50 rounded-control border border-border transition-colors shadow-2xs cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>

            {dateValidationError && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-control px-2.5 py-1">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{dateValidationError}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Content */}
      {isOpen && (
        <div className="p-3.5 sm:p-6 min-w-0">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 sm:py-16 space-y-3">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-accent" />
              <p className="text-xs font-medium text-muted">
                Loading {activeDateLabel} inventory movements...
              </p>
            </div>
          ) : error ? (
            <div className="rounded-control border border-red-200 bg-red-50/50 p-4 sm:p-6 text-center">
              <AlertCircle className="h-7 w-7 text-red-500 mx-auto mb-2" />
              <p className="text-xs sm:text-sm font-semibold text-red-800">{error}</p>
              <button
                type="button"
                onClick={() => {
                  if (selectedPeriod === "custom") {
                    fetchChartData("custom", customStartDate, customEndDate);
                  } else {
                    fetchChartData(selectedPeriod);
                  }
                }}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-control hover:bg-red-50 transition shadow-2xs cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Loading
              </button>
            </div>
          ) : chartData?.type === "movement_trend" && chartData.data.length === 0 ? (
            <div className="py-12 sm:py-14 text-center text-muted">
              <Clock className="h-9 w-9 mx-auto text-slate-300 mb-2" />
              <p className="text-sm font-semibold text-ink">No Movement Data Found</p>
              <p className="text-xs text-muted mt-1 px-2">
                No Stock In or Stock Out transactions were recorded for {activeDateLabel}.
              </p>
              {selectedPeriod !== "last_7_days" && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary bg-white border border-border rounded-control hover:bg-page transition shadow-2xs cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Show Last 7 Days</span>
                </button>
              )}
            </div>
          ) : chartData?.type === "movement_trend" ? (
            <div className="min-w-0">
              {/* Responsive Summary KPI Cards: 1-col on mobile, 2-col on xs/sm, 4-col on lg */}
              <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 mb-4 sm:mb-5">
                {/* Stock In (Received) - Green */}
                <div className="rounded-control border border-border bg-white p-3 sm:p-3.5 shadow-2xs flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] sm:text-[11px] font-semibold text-muted uppercase tracking-wider">
                      Stock In (Received)
                    </p>
                    <p className="text-base sm:text-lg font-bold text-emerald-600 mt-0.5 tabular-nums truncate">
                      +{totalStockIn.toLocaleString()} units
                    </p>
                  </div>
                  <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-emerald-50 text-emerald-600">
                    <ArrowDownLeft className="h-4 w-4" />
                  </div>
                </div>

                {/* Stock Out (Issued) - Red */}
                <div className="rounded-control border border-border bg-white p-3 sm:p-3.5 shadow-2xs flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] sm:text-[11px] font-semibold text-muted uppercase tracking-wider">
                      Stock Out (Issued)
                    </p>
                    <p className="text-base sm:text-lg font-bold text-red-600 mt-0.5 tabular-nums truncate">
                      -{totalStockOut.toLocaleString()} units
                    </p>
                  </div>
                  <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-red-50 text-red-600">
                    <ArrowUpRight className="h-4 w-4" />
                  </div>
                </div>

                {/* Net Flow */}
                <div className="rounded-control border border-border bg-white p-3 sm:p-3.5 shadow-2xs flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] sm:text-[11px] font-semibold text-muted uppercase tracking-wider">
                      Net Flow
                    </p>
                    <p
                      className={`text-base sm:text-lg font-bold mt-0.5 tabular-nums truncate ${
                        netMovement >= 0 ? "text-primary" : "text-rose-600"
                      }`}
                    >
                      {netMovement >= 0 ? `+${netMovement.toLocaleString()}` : netMovement.toLocaleString()} units
                    </p>
                  </div>
                  <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-blue-50 text-accent">
                    <TrendingUp className="h-4 w-4" />
                  </div>
                </div>

                {/* Sampled Records */}
                <div className="rounded-control border border-border bg-white p-3 sm:p-3.5 shadow-2xs flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] sm:text-[11px] font-semibold text-muted uppercase tracking-wider">
                      Ledger Entries
                    </p>
                    <p className="text-base sm:text-lg font-bold text-ink mt-0.5 tabular-nums truncate">
                      {sampledRecords.toLocaleString()} entries
                    </p>
                  </div>
                  <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-slate-100 text-slate-600">
                    <History className="h-4 w-4" />
                  </div>
                </div>
              </div>

              {/* Chart Header Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 mb-3 sm:mb-4 pb-2 border-b border-border text-xs">
                <span className="font-semibold text-ink">
                  Stock Movements by Date ({activeDateLabel})
                </span>
                <span className="text-[11px] sm:text-xs text-muted">
                  Side-by-side: Green (Stock In) vs Red (Stock Out)
                </span>
              </div>

              {/* Combined Grouped Bar Chart with side-by-side bars */}
              <div className="h-56 xs:h-64 sm:h-72 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData.data}
                    margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: "#64748b", fontSize: 10 }}
                      axisLine={{ stroke: "#e2e8f0" }}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fill: "#64748b", fontSize: 10 }}
                      axisLine={{ stroke: "#e2e8f0" }}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      formatter={(value: any, name: any) => [
                        `${Number(value).toLocaleString()} units`,
                        name,
                      ]}
                      contentStyle={{
                        backgroundColor: "#ffffff",
                        borderColor: "#e2e8f0",
                        borderRadius: "8px",
                        fontSize: "12px",
                        boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                      }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: "11px", paddingTop: "8px" }}
                    />
                    {/* Stock In: Green side-by-side bar */}
                    <Bar
                      dataKey="stockIn"
                      name="Stock In"
                      fill="#10b981"
                      radius={[4, 4, 0, 0]}
                    />
                    {/* Stock Out: Red side-by-side bar */}
                    <Bar
                      dataKey="stockOut"
                      name="Stock Out"
                      fill="#ef4444"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              {/* Snapshot Summary Fallback when no movements exist in the entire catalog */}
              <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3.5 mb-4 sm:mb-5">
                {(chartData?.data || []).map((metricItem, idx) => (
                  <div
                    key={metricItem.metric || idx}
                    className="rounded-control border border-border bg-white p-3 sm:p-3.5 shadow-2xs flex items-center justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] sm:text-[11px] font-semibold text-muted uppercase tracking-wider truncate">
                        {metricItem.metric}
                      </p>
                      <p className="text-base sm:text-lg font-bold text-ink mt-0.5 tabular-nums truncate">
                        {(metricItem.value ?? 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-control bg-blue-50 text-accent">
                      <BarChart3 className="h-4 w-4" />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 mb-3 sm:mb-4 pb-2 border-b border-border text-xs">
                <span className="font-semibold text-ink">
                  Catalog Inventory Overview Projection
                </span>
                <span className="self-start sm:self-auto text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-medium border border-amber-200">
                  Snapshot Projection
                </span>
              </div>
              <div className="h-56 xs:h-64 sm:h-72 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData?.data || []}
                    margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis
                      dataKey="metric"
                      tick={{ fill: "#64748b", fontSize: 10 }}
                      axisLine={{ stroke: "#e2e8f0" }}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fill: "#64748b", fontSize: 10 }}
                      axisLine={{ stroke: "#e2e8f0" }}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      formatter={(value: any, name: any) => [
                        `${Number(value).toLocaleString()}`,
                        name,
                      ]}
                      contentStyle={{
                        backgroundColor: "#ffffff",
                        borderColor: "#e2e8f0",
                        borderRadius: "8px",
                        fontSize: "12px",
                      }}
                    />
                    <Bar
                      dataKey="value"
                      name="Total Count / Units"
                      fill="#3478F6"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
