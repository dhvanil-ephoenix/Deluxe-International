import "server-only";

import { serverCache } from "@/lib/server-cache";

const INVENTORY_SUMMARY_TTL_MS = 60_000;

function inventorySummaryCacheKey() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `inventory-summary:${projectId}`;
}

export function getCachedInventorySummary(_ttlMs = 30000) {
  const cached = serverCache.get(inventorySummaryCacheKey());
  return cached ?? null;
}

export function setCachedInventorySummary(data: unknown) {
  serverCache.set(inventorySummaryCacheKey(), data, INVENTORY_SUMMARY_TTL_MS);
}

export function getOrSetInventorySummary<T>(loader: () => Promise<T>) {
  return serverCache.getOrSet(inventorySummaryCacheKey(), loader, INVENTORY_SUMMARY_TTL_MS);
}

export function invalidateInventorySummaryCache() {
  serverCache.delete(inventorySummaryCacheKey());
}
