import "server-only";

import { getAdminDb } from "./firebase-admin";
import {
  type CatalogFiltersData,
  computeUpdatedFilterFacets,
} from "./catalog-filters-shared";

export * from "./catalog-filters-shared";

// In-memory cache for fast, zero-read responses on repeated calls
let cachedFilters: { data: { finishes: string[]; sizes: string[] }; timestamp: number } | null = null;
const CACHE_TTL_MS = 60 * 1000; // 60 seconds

export function invalidateCatalogFiltersCache() {
  cachedFilters = null;
}

/**
 * Rebuilds the catalog filter options projection by scanning existing product variants.
 * Uses Firestore select("variants", "finish", "size") to minimize read bandwidth.
 */
export async function rebuildCatalogFilters(
  db: FirebaseFirestore.Firestore
): Promise<CatalogFiltersData> {
  const productsCol = db.collection("products");
  const snapshot = await productsCol.select("variants", "finish", "size").get();

  const allVariants: Array<{ finish?: string; size?: string }> = [];

  snapshot.forEach((doc) => {
    const data = doc.data() || {};
    const variants = Array.isArray(data.variants) && data.variants.length > 0
      ? data.variants
      : (data.finish || data.size ? [data] : []);

    for (const v of variants) {
      allVariants.push({ finish: v.finish, size: v.size });
    }
  });

  const payload = computeUpdatedFilterFacets(undefined, { additions: allVariants });

  await db.collection("metadata").doc("catalog_filters").set(payload, { merge: true });
  invalidateCatalogFiltersCache();
  return payload;
}

/**
 * Fetches distinct finishes and sizes for the catalog filter dropdowns.
 * Uses an in-memory cache (60s TTL) and Firestore metadata projection document.
 * Requires 0 Firestore reads on cache hits, and 1 document read on cache misses.
 */
export async function getCatalogFilterOptions(): Promise<{ finishes: string[]; sizes: string[] }> {
  const now = Date.now();
  if (cachedFilters && now - cachedFilters.timestamp < CACHE_TTL_MS) {
    return cachedFilters.data;
  }

  const db = getAdminDb();
  const filtersDocRef = db.collection("metadata").doc("catalog_filters");
  const snap = await filtersDocRef.get();

  if (snap.exists) {
    const data = snap.data() as CatalogFiltersData | undefined;
    if (data && Array.isArray(data.finishes) && Array.isArray(data.sizes)) {
      const result = {
        finishes: data.finishes,
        sizes: data.sizes,
      };
      cachedFilters = { data: result, timestamp: now };
      return result;
    }
  }

  // Self-healing bootstrap if metadata document is absent or uninitialized
  const rebuilt = await rebuildCatalogFilters(db);
  const result = {
    finishes: rebuilt.finishes,
    sizes: rebuilt.sizes,
  };
  cachedFilters = { data: result, timestamp: now };
  return result;
}
