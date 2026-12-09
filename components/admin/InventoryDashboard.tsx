"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, DollarSign, Download, Ellipsis, LayoutDashboard, LayoutGrid, Package, RefreshCw, Search, TrendingDown, TrendingUp } from "lucide-react";
import { matchesProductSearch } from "@/lib/product-search";
import type { LucideIcon } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { DashboardActivity, DashboardMetric, DashboardResponse } from "@/types/dashboard";
import { readClientCache, refreshClientCache, writePageState, readPageState } from "@/lib/client-cache";
import { PageHeader } from "./PageHeader";

const EMPTY_DASHBOARD: DashboardResponse = { summary: { totalProducts: 0, totalStockQuantity: 0, lowStockItems: 0, outOfStockItems: 0, totalCategories: 0, totalSuppliers: 0, todaysSales: 0, monthlySales: 0, monthlyPurchases: 0, revenue: 0, updatedAt: null }, salesOverview: [], inventoryStatus: [], recentSales: [], recentPurchases: [], recentMovements: [], lowStockProducts: [] };
const statusColors = ["#3478F6", "#F59E0B", "#EF4444"];

type MovementRange = "7" | "30" | "90" | "custom";
type MovementPoint = { rawDate: string; date: string; stockIn: number; stockOut: number; count?: number };

function dateInputValue(date: Date) { return date.toISOString().slice(0, 10); }
function getMovementDates(range: MovementRange, start: string, end: string) {
  const today = new Date();
  const endDate = range === "custom" && end ? new Date(`${end}T00:00:00.000Z`) : today;
  const startDate = range === "custom" && start ? new Date(`${start}T00:00:00.000Z`) : new Date(endDate.getTime() - (Number(range) - 1) * 86400000);
  return { startDate: dateInputValue(startDate), endDate: dateInputValue(endDate) };
}
function fillMovementDates(data: MovementPoint[], startDate: string, endDate: string) {
  const byDate = new Map(data.map((item) => [item.rawDate, item]));
  const result: MovementPoint[] = [];
  const cursor = new Date(`${startDate}T00:00:00.000Z`);
  const last = new Date(`${endDate}T00:00:00.000Z`);
  while (cursor <= last) {
    const rawDate = dateInputValue(cursor);
    const existing = byDate.get(rawDate);
    result.push(existing ?? { rawDate, date: cursor.toLocaleDateString("en-US", { month: "short", day: "numeric" }), stockIn: 0, stockOut: 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function formatCurrency(value: number) { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value); }
function formatNumber(value: number) { return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value); }
function formatTime(value: string | null) { if (!value) return "No timestamp"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "No timestamp" : date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }

function KpiCard({ title, value, icon: Icon, iconClass, loading }: { title: string; value: string; icon: LucideIcon; iconClass: string; loading: boolean }) {
  return <Card className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-sm font-medium text-slate-500 dark:text-slate-400">{title}</p>{loading ? <Skeleton className="mt-3 h-8 w-28" /> : <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{value}</p>}</div><span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconClass}`}><Icon size={20} /></span></div></Card>;
}

function ActivityList({ items, emptyLabel }: { items: DashboardActivity[]; emptyLabel: string }) {
  if (!items.length) return <div className="flex min-h-36 items-center justify-center rounded-xl border border-dashed border-slate-200 text-center text-sm text-slate-400 dark:border-slate-800">{emptyLabel}</div>;
  return <>
    <div className="space-y-3 lg:hidden">{items.map((item) => {
      const isStockOut = String(item.movementType || "").toLowerCase() === "issued" || String(item.movementType || "").toLowerCase().includes("out");
      return <div key={item.id} className="min-w-0 rounded-xl border border-slate-100 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900/30">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isStockOut ? "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300" : "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300"}`}>{isStockOut ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${isStockOut ? "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"}`}>{isStockOut ? "Stock Out" : "Stock In"}</span>
          </div>
          <span className={`shrink-0 text-sm font-extrabold tabular-nums ${isStockOut ? "text-amber-600" : "text-emerald-600"}`}>{isStockOut ? "-" : "+"}{formatNumber(Math.abs(item.quantity ?? 0))}</span>
        </div>
        <div className="mt-2 min-w-0 pl-10">
          <p className="truncate text-sm font-bold text-slate-800 dark:text-slate-200" title={item.productName || item.detail}>{item.productName || item.detail}</p>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{item.finish || "—"} <span className="text-slate-300">•</span> {item.size || "—"}</p>
          <time className="mt-1 block truncate text-[11px] text-slate-400">{formatTime(item.timestamp)}</time>
        </div>
      </div>;
    })}</div>
    <div className="hidden space-y-3 lg:block">{items.map((item) => {
    const isStockOut = String(item.movementType || "").toLowerCase() === "issued" || String(item.movementType || "").toLowerCase().includes("out");
    return <div key={item.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:bg-slate-50/70 dark:border-slate-800 dark:hover:bg-slate-800/30">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${isStockOut ? "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300" : "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300"}`}>{isStockOut ? <ArrowUpRight size={17} /> : <ArrowDownLeft size={17} />}</span>
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-slate-800 dark:text-slate-200">{item.productName || item.detail}</p><p className="truncate text-xs text-slate-500 dark:text-slate-400">{isStockOut ? "Stock Out" : "Stock In"} · {item.finish || "—"} / {item.size || "—"}{item.adminEmail ? ` · ${item.adminEmail}` : ""}</p></div>
      <div className="shrink-0 text-right"><p className={`text-sm font-bold tabular-nums ${isStockOut ? "text-rose-600" : "text-emerald-600"}`}>{isStockOut ? "-" : "+"}{formatNumber(Math.abs(item.quantity ?? 0))}</p><time className="text-[11px] text-slate-400">{formatTime(item.timestamp)}</time></div>
    </div>;
    })}</div>
  </>;
}

export function InventoryDashboard() {
  const dashboardCacheKey = "dashboard:response";
  const cachedDashboard = readClientCache<DashboardResponse>(dashboardCacheKey);
  const savedState = readPageState<{ search: string; page: number; activityTab: "all" | "in" | "out"; movementRange: MovementRange; customStart: string; customEnd: string }>("dashboard:state");
  const [dashboard, setDashboard] = useState<DashboardResponse>(cachedDashboard?.value ?? EMPTY_DASHBOARD);
  const [loading, setLoading] = useState(!cachedDashboard);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(savedState?.search ?? "");
  const [page, setPage] = useState(savedState?.page ?? 1);
  const [activityTab, setActivityTab] = useState<"all" | "in" | "out">(savedState?.activityTab ?? "all");
  const [movementRange, setMovementRange] = useState<MovementRange>(savedState?.movementRange ?? "7");
  const [customStart, setCustomStart] = useState(savedState?.customStart ?? "");
  const [customEnd, setCustomEnd] = useState(savedState?.customEnd ?? "");
  const [movementData, setMovementData] = useState<MovementPoint[]>([]);
  const [movementLoading, setMovementLoading] = useState(true);
  const [movementError, setMovementError] = useState<string | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [inventoryStatusOpen, setInventoryStatusOpen] = useState(false);
  const [inventoryStatusData, setInventoryStatusData] = useState<DashboardMetric[]>([]);
  const [inventoryStatusLoading, setInventoryStatusLoading] = useState(false);
  const [inventoryStatusError, setInventoryStatusError] = useState<string | null>(null);

  const exportDashboard = () => {
    const rows = [
      ["Type", "Name", "Detail", "Timestamp"],
      ...dashboard.recentSales.map((item) => ["Sale", item.title, item.detail, item.timestamp ?? ""]),
      ...dashboard.recentPurchases.map((item) => ["Purchase", item.title, item.detail, item.timestamp ?? ""]),
      ...dashboard.lowStockProducts.map((product) => ["Low stock", product.name, `${product.stock} of ${product.threshold} units`, product.sku]),
    ];
    const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `inventory-dashboard-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const loadDashboard = async () => {
    const cached = readClientCache<DashboardResponse>(dashboardCacheKey);
    if (cached) { setDashboard(cached.value); setLoading(false); if (!cached.stale) return; }
    else setLoading(true);
    setError(null);
    try { const body = await refreshClientCache(dashboardCacheKey, async () => { const response = await fetch("/api/admin/dashboard", { credentials: "include", cache: "no-store" }); const value = await response.json(); if (!response.ok) throw new Error(value.error || "Unable to load dashboard data."); return value as DashboardResponse; }, 45_000, 120_000); setDashboard(body); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Unable to load dashboard data."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void loadDashboard(); }, []);
  useEffect(() => { writePageState("dashboard:state", { search, page, activityTab, movementRange, customStart, customEnd }); }, [search, page, activityTab, movementRange, customStart, customEnd]);
  const loadMovementChart = useCallback(async () => {
    if (movementRange === "custom" && (!customStart || !customEnd)) return;
    const { startDate, endDate } = getMovementDates(movementRange, customStart, customEnd);
    const movementCacheKey = `dashboard:movement:${startDate}:${endDate}`;
    const cached = readClientCache<{ data?: MovementPoint[]; type?: string }>(movementCacheKey);
    if (cached) {
      setMovementData(Array.isArray(cached.value.data) && cached.value.type === "movement_trend" ? fillMovementDates(cached.value.data, startDate, endDate) : []);
      setMovementLoading(false);
      if (!cached.stale) return;
    } else setMovementLoading(true);
    setMovementError(null);
    try {
      const body = await refreshClientCache(movementCacheKey, async () => {
        const response = await fetch(`/api/admin/reports/chart?startDate=${startDate}&endDate=${endDate}`, { credentials: "include", cache: "no-store" });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Unable to load movement analytics.");
        return value as { data?: MovementPoint[]; type?: string };
      }, 30_000, 120_000);
      setMovementData(Array.isArray(body.data) && body.type === "movement_trend" ? fillMovementDates(body.data, startDate, endDate) : []);
    } catch (loadError) {
      setMovementError(loadError instanceof Error ? loadError.message : "Unable to load movement analytics.");
    } finally {
      setMovementLoading(false);
    }
  }, [movementRange, customStart, customEnd]);
  useEffect(() => { if (analyticsOpen) void loadMovementChart(); }, [analyticsOpen, loadMovementChart]);
  const loadInventoryStatus = useCallback(async () => {
    const cacheKey = "dashboard:inventory-status";
    const cached = readClientCache<{ inventoryStatus?: DashboardMetric[] }>(cacheKey);
    if (cached) {
      setInventoryStatusData(Array.isArray(cached.value.inventoryStatus) ? cached.value.inventoryStatus : []);
      setInventoryStatusLoading(false);
      if (!cached.stale) return;
    } else setInventoryStatusLoading(true);
    setInventoryStatusError(null);
    try {
      const body = await refreshClientCache(cacheKey, async () => {
        const response = await fetch("/api/inventory/summary", { credentials: "include", cache: "no-store" });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Unable to load inventory status.");
        return value as { inventoryStatus?: DashboardMetric[] };
      }, 30_000, 120_000);
      setInventoryStatusData(Array.isArray(body.inventoryStatus) ? body.inventoryStatus : []);
    } catch (loadError) {
      setInventoryStatusError(loadError instanceof Error ? loadError.message : "Unable to load inventory status.");
    } finally {
      setInventoryStatusLoading(false);
    }
  }, []);
  useEffect(() => { if (inventoryStatusOpen) void loadInventoryStatus(); }, [inventoryStatusOpen, loadInventoryStatus]);

  const filteredProducts = useMemo(() => dashboard.lowStockProducts.filter((product) => matchesProductSearch(search, product.name, product.sku, product.category)), [dashboard.lowStockProducts, search]);
  const pageSize = 5; const pageCount = Math.max(1, Math.ceil(filteredProducts.length / pageSize)); const pageProducts = filteredProducts.slice((page - 1) * pageSize, page * pageSize); const summary = dashboard.summary;
  const activityItems = (dashboard.recentMovements ?? []).filter((item) => activityTab === "all" || (activityTab === "in" ? String(item.movementType || "").toLowerCase() === "received" : String(item.movementType || "").toLowerCase() === "issued"));
  useEffect(() => { setPage(1); }, [search]);

  return <div className="bg-page text-ink">
    <div className="space-y-7">
      <PageHeader eyebrow="INVENTORY OVERVIEW" title="Dashboard" subtitle="Monitor inventory performance and stock activity." icon={LayoutDashboard} actions={<><button type="button" onClick={() => void loadDashboard()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-semibold text-ink hover:border-accent hover:text-accent disabled:opacity-60"><RefreshCw size={16} className={loading ? "animate-spin" : ""} /> Refresh</button><button type="button" onClick={exportDashboard} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-control bg-primary px-4 text-sm font-semibold text-white shadow-card hover:bg-primary-hover disabled:opacity-60"><Download size={16} /> Export</button></>} />
      {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"><span>{error}</span><button type="button" onClick={() => void loadDashboard()} className="font-semibold underline">Try again</button></div>}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><KpiCard title="Total products" value={formatNumber(summary.totalProducts)} icon={Package} iconClass="bg-accent/10 text-accent dark:bg-accent/15 dark:text-accent" loading={loading} /><KpiCard title="Total stock quantity" value={formatNumber(summary.totalStockQuantity)} icon={LayoutGrid} iconClass="bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary" loading={loading} /><KpiCard title="Low stock items" value={formatNumber(summary.lowStockItems)} icon={TrendingDown} iconClass="bg-accent/10 text-accent dark:bg-accent/15 dark:text-accent" loading={loading} /><KpiCard title="Out of stock items" value={formatNumber(summary.outOfStockItems)} icon={Package} iconClass="bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary" loading={loading} /></section>
      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.85fr)]"><Card className="p-5 sm:p-6"><div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between"><div><h2 className="text-base font-bold text-slate-900 dark:text-white">Stock In vs Stock Out</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Inventory movement overview</p></div><div className="flex flex-wrap items-center gap-2"><select value={movementRange} onChange={(event) => setMovementRange(event.target.value as MovementRange)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 outline-none focus:border-accent dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="90">Last 90 Days</option><option value="custom">Custom Date Range</option></select>{movementRange === "custom" && <><input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 outline-none focus:border-accent dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300" aria-label="Movement start date" /><input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 outline-none focus:border-accent dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300" aria-label="Movement end date" /></>}</div></div>{analyticsOpen ? (movementError ? <div role="alert" className="flex h-64 items-center justify-center gap-3 rounded-xl border border-dashed border-rose-200 px-4 text-center text-sm text-rose-600"><span>{movementError}</span><button type="button" onClick={() => { setMovementError(null); void loadMovementChart(); }} className="font-semibold underline">Retry</button></div> : movementLoading ? <div className="flex h-64 items-center justify-center"><Skeleton className="h-48 w-full" /></div> : !movementData.length ? <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-400 dark:border-slate-800">No stock movements recorded for this date range.</div> : <div className="h-64 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={movementData} margin={{ top: 8, right: 4, left: -22, bottom: 0 }}><defs><linearGradient id="salesGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#3478F6" stopOpacity={0.25} /><stop offset="100%" stopColor="#3478F6" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#E8EDF3" strokeDasharray="4 4" /><XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#64748B" }} /><YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#64748B" }} tickFormatter={(value) => formatNumber(Number(value))} /><Tooltip formatter={(value, name) => [formatNumber(Number(value)), name]} contentStyle={{ borderRadius: 12, border: "1px solid #E8EDF3", fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 12, paddingTop: 12 }} /><Bar dataKey="stockIn" name="Stock In" fill="#142B4A" radius={[4, 4, 0, 0]} /><Bar dataKey="stockOut" name="Stock Out" fill="#3478F6" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>) : <div className="flex h-64 flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-blue-200 bg-blue-50/40 px-5 text-center dark:border-blue-900/50 dark:bg-blue-950/20"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary dark:bg-primary/20 dark:text-blue-300"><TrendingUp size={24} /></span><div><p className="text-sm font-bold text-ink dark:text-white">Explore stock movement analytics</p><p className="mt-1 text-xs text-muted">Load daily Stock In and Stock Out activity.</p></div><button type="button" onClick={() => setAnalyticsOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-control bg-primary px-4 text-sm font-semibold text-white shadow-card transition hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2">View Stock Movement <TrendingUp size={16} /></button></div>}</Card><Card className="p-5 sm:p-6"><div className="flex items-start justify-between"><div><h2 className="text-base font-bold text-slate-900 dark:text-white">Inventory status</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Current stock distribution</p></div><button type="button" aria-label="Inventory options" onClick={() => document.getElementById("low-stock-products")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="text-slate-400 hover:text-accent"><Ellipsis size={20} /></button></div>{inventoryStatusOpen ? (inventoryStatusError ? <div role="alert" className="flex h-52 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-rose-200 px-4 text-center text-sm text-rose-600"><span>{inventoryStatusError}</span><button type="button" onClick={() => { setInventoryStatusError(null); void loadInventoryStatus(); }} className="font-semibold underline">Retry</button></div> : inventoryStatusLoading ? <div className="flex h-52 items-center justify-center"><Skeleton className="h-40 w-full" /></div> : !inventoryStatusData.length ? <div className="mt-6 flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-200 text-center text-sm text-slate-400 dark:border-slate-800">No inventory status data available.</div> : <><div className="relative mx-auto mt-3 h-52 w-52"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={inventoryStatusData} dataKey="value" nameKey="label" innerRadius={68} outerRadius={92} paddingAngle={4} stroke="none">{inventoryStatusData.map((item, index) => <Cell key={item.label} fill={statusColors[index % statusColors.length]} />)}</Pie><Tooltip formatter={(value) => [formatNumber(Number(value)), "Units"]} /></PieChart></ResponsiveContainer></div><div className="mt-2 space-y-3">{inventoryStatusData.map((item, index) => <div key={item.label} className="flex items-center justify-between text-sm"><span className="flex items-center gap-2 text-slate-500 dark:text-slate-400"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: statusColors[index % statusColors.length] }} />{item.label}</span><span className="font-semibold text-slate-800 dark:text-slate-200">{formatNumber(item.value)}</span></div>)}</div></>) : <div className="relative mt-6 h-64 w-full rounded-xl border border-dashed border-blue-200 bg-blue-50/40"><div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-5 text-center"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary dark:bg-primary/20 dark:text-blue-300"><LayoutGrid size={24} /></span><div className="flex w-full max-w-sm flex-col items-center gap-1 text-center"><p className="text-sm font-bold text-ink dark:text-white">Explore inventory status</p><p className="text-xs text-muted">View the current distribution of your stock.</p></div><button type="button" onClick={() => setInventoryStatusOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-control bg-primary px-4 text-sm font-semibold text-white shadow-card transition hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2">View Inventory Status <LayoutGrid size={16} /></button></div></div>}</Card></section>
      <section id="low-stock-products" className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.85fr)]"><Card className="overflow-hidden"><div className="flex items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800 sm:p-6"><div><h2 className="text-base font-bold text-slate-900 dark:text-white">Low stock products</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Products that need your attention</p></div><Link href="/admin/inventory" className="text-sm font-semibold text-accent dark:text-accent">View all</Link></div><div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="bg-slate-50/70 text-xs uppercase tracking-wider text-slate-400 dark:bg-slate-800/40"><tr><th className="px-5 py-3.5 font-semibold sm:px-6">Product</th><th className="px-3 py-3.5 font-semibold">Category</th><th className="px-3 py-3.5 font-semibold">In stock</th><th className="px-3 py-3.5 font-semibold">Status</th><th className="px-5 py-3.5 sm:px-6" /></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{loading ? Array.from({ length: 5 }, (_, index) => <tr key={index}><td className="px-5 py-4 sm:px-6"><Skeleton className="h-10 w-48" /></td><td><Skeleton className="h-4 w-20" /></td><td><Skeleton className="h-4 w-12" /></td><td><Skeleton className="h-6 w-20" /></td><td /></tr>) : pageProducts.map((product) => <tr key={product.id} className="transition hover:bg-slate-50/70 dark:hover:bg-slate-800/30"><td className="px-5 py-4 sm:px-6"><div className="flex items-center gap-3"><span className="h-10 w-10 rounded-lg bg-slate-100 dark:bg-slate-800" /><div><p className="font-semibold text-slate-800 dark:text-slate-200">{product.name}</p><p className="mt-0.5 text-xs text-slate-400">{product.sku}</p></div></div></td><td className="px-3 py-4 text-slate-500 dark:text-slate-400">{product.category}</td><td className="px-3 py-4"><span className="font-semibold text-slate-800 dark:text-slate-200">{formatNumber(product.stock)}</span><span className="text-slate-400"> / {formatNumber(product.threshold)}</span></td><td className="px-3 py-4"><Badge className={product.stock === 0 ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300" : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"}>{product.stock === 0 ? "Out of stock" : "Low stock"}</Badge></td><td className="px-5 py-4 text-right sm:px-6"><button type="button" aria-label={`More options for ${product.name}`} className="text-slate-400"><Ellipsis size={18} /></button></td></tr>)}</tbody></table>{!loading && !pageProducts.length && <p className="px-6 py-10 text-center text-sm text-slate-500">No low-stock products found.</p>}</div><div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-400 dark:border-slate-800 sm:px-6"><span>{filteredProducts.length ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filteredProducts.length)} of ${filteredProducts.length}` : "No records"}</span><div className="flex gap-1"><button type="button" aria-label="Previous page" disabled={page === 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"><ChevronLeft size={16} /></button><button type="button" aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"><ChevronRight size={16} /></button></div></div></Card><Card className="p-5 sm:p-6"><div className="flex items-start justify-between"><div><h2 className="text-base font-bold text-slate-900 dark:text-white">Recent Stock Movements</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Latest warehouse stock activity</p></div><Link href="/admin/reports" className="text-sm font-semibold text-accent">View all</Link></div><div className="mt-5 flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800"><button type="button" onClick={() => setActivityTab("all")} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${activityTab === "all" ? "bg-white text-accent shadow-sm dark:bg-slate-700 dark:text-accent" : "text-slate-500"}`}>All</button><button type="button" onClick={() => setActivityTab("in")} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${activityTab === "in" ? "bg-white text-accent shadow-sm dark:bg-slate-700 dark:text-accent" : "text-slate-500"}`}>Stock In</button><button type="button" onClick={() => setActivityTab("out")} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${activityTab === "out" ? "bg-white text-accent shadow-sm dark:bg-slate-700 dark:text-accent" : "text-slate-500"}`}>Stock Out</button></div><div className="mt-5">{loading ? <div className="space-y-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="flex gap-3"><Skeleton className="h-9 w-9 rounded-xl" /><Skeleton className="h-9 flex-1" /></div>)}</div> : <ActivityList items={activityItems} emptyLabel={activityTab === "all" ? "No stock movements yet." : activityTab === "in" ? "No stock in movements yet." : "No stock out movements yet."} />}</div></Card></section>
    </div>
  </div>;
}
