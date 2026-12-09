import type { DashboardResponse } from "@/types/dashboard";
import { serverCache } from "@/lib/server-cache";

const DASHBOARD_FRESH_TTL_MS = 90_000;
const DASHBOARD_STALE_TTL_MS = 120_000;
const MOVEMENT_CHART_FRESH_TTL_MS = 60_000;
const MOVEMENT_CHART_STALE_TTL_MS = 120_000;
const MOVEMENT_HISTORY_FRESH_TTL_MS = 15_000;
const MOVEMENT_HISTORY_STALE_TTL_MS = 60_000;
let dashboardRefreshInFlight = false;
let dashboardBuildInFlight: Promise<DashboardResponse> | null = null;

function dashboardCacheKey() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `dashboard:${projectId}`;
}

export function getCachedDashboard() {
  return serverCache.getWithStale<DashboardResponse>(dashboardCacheKey());
}

export function setCachedDashboard(value: DashboardResponse) {
  serverCache.set(dashboardCacheKey(), value, DASHBOARD_FRESH_TTL_MS, DASHBOARD_STALE_TTL_MS);
}

export function invalidateDashboardCache() {
  serverCache.delete(dashboardCacheKey());
  invalidateMovementChartCache();
  invalidateMovementHistoryCache();
}

export function beginDashboardRefresh() {
  if (dashboardRefreshInFlight) return false;
  dashboardRefreshInFlight = true;
  return true;
}

export function endDashboardRefresh() {
  dashboardRefreshInFlight = false;
}

export function getOrBuildDashboard(loader: () => Promise<DashboardResponse>) {
  if (!dashboardBuildInFlight) {
    dashboardBuildInFlight = loader()
      .then((value) => {
        setCachedDashboard(value);
        return value;
      })
      .finally(() => {
        dashboardBuildInFlight = null;
      });
  }
  return dashboardBuildInFlight;
}

function movementChartCacheKey(startDate: string, endDate: string) {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `dashboard-movement-chart:${projectId}:${startDate || "all"}:${endDate || "all"}`;
}

export function getCachedMovementChart<T>(startDate: string, endDate: string) {
  return serverCache.getWithStale<T>(movementChartCacheKey(startDate, endDate));
}

export function setCachedMovementChart<T>(startDate: string, endDate: string, value: T) {
  serverCache.set(movementChartCacheKey(startDate, endDate), value, MOVEMENT_CHART_FRESH_TTL_MS, MOVEMENT_CHART_STALE_TTL_MS);
}

export function invalidateMovementChartCache() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  serverCache.deleteByPrefix(`dashboard-movement-chart:${projectId}:`);
}

function movementHistoryCacheKey(queryKey: string) {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `dashboard-movement-history:${projectId}:${queryKey}`;
}

export function getCachedMovementHistory<T>(queryKey: string) {
  return serverCache.getWithStale<T>(movementHistoryCacheKey(queryKey));
}

export function setCachedMovementHistory<T>(queryKey: string, value: T) {
  serverCache.set(movementHistoryCacheKey(queryKey), value, MOVEMENT_HISTORY_FRESH_TTL_MS, MOVEMENT_HISTORY_STALE_TTL_MS);
}

export function invalidateMovementHistoryCache() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  serverCache.deleteByPrefix(`dashboard-movement-history:${projectId}:`);
}
