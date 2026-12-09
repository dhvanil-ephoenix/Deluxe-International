import "server-only";

import { DocumentSnapshot, Query } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import { groupProductRecords } from "./product-groups";
import { Product, ProductGroup } from "./validation";
import { serverCache } from "./server-cache";
import { matchesProductDocument, normalizeProductSearch } from "./product-search";

export type ProductGroupQueryOptions = {
  search?: string;
  finish?: string;
  size?: string;
  stockStatus?: "all" | "in-stock" | "low" | "out";
  limit?: number; // Maximum product groups to return per page (default: 10)
  cursorDocId?: string;
  includeCounts?: boolean; // When false, reuses known client totals to save Firestore count reads
};

export type ProductGroupQueryResult = {
  groups: ProductGroup[];
  nextCursorDocId: string | null;
  totalGroupsCount?: number;
  totalVariantsCount?: number;
};

// In-memory cursor snapshot cache to avoid reading cursor docs from Firestore during pagination
const cursorSnapshotCache = new Map<string, DocumentSnapshot>();
const PRODUCT_GROUPS_TTL_MS = 30_000;
const PRODUCT_GROUPS_STALE_TTL_MS = 90_000;

function productGroupsCachePrefix() {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `product-groups:${projectId}:`;
}

function productGroupsCacheKey(options: ProductGroupQueryOptions) {
  return `${productGroupsCachePrefix()}${JSON.stringify({
    search: normalizeProductSearch(options.search),
    finish: options.finish?.trim() || "",
    size: options.size?.trim() || "",
    stockStatus: options.stockStatus || "all",
    limit: options.limit || 10,
    cursorDocId: options.cursorDocId || "",
    includeCounts: options.includeCounts,
  })}`;
}

// In-memory metadata projection cache (60s TTL)
let cachedProductCounts: { totalGroups: number; totalVariants: number; timestamp: number } | null = null;

function matchesVariantFilters(
  data: FirebaseFirestore.DocumentData,
  finish: string,
  size: string,
  stockStatus: "all" | "in-stock" | "low" | "out"
) {
  const variants = Array.isArray(data.variants) && data.variants.length > 0 ? data.variants : [data];

  return variants.some((variant: FirebaseFirestore.DocumentData) => {
    const variantFinish = String(variant.finish ?? data.finish ?? "").trim().toLowerCase();
    const variantSize = String(variant.size ?? data.size ?? "").trim().toLowerCase();
    const stock = Number(variant.currentStock ?? variant.totalUnits ?? data.currentStock ?? data.totalUnits ?? 0);
    const matchesStatus = stockStatus === "all"
      || (stockStatus === "out" && stock === 0)
      || (stockStatus === "low" && stock > 0 && stock < 10)
      || (stockStatus === "in-stock" && stock >= 10);

    return matchesStatus && (!finish || variantFinish === finish) && (!size || variantSize === size);
  });
}

function normalizeBuyingPrice(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const numericValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0 ? numericValue : undefined;
}

export function invalidateProductCountsCache() {
  cachedProductCounts = null;
  serverCache.deleteByPrefix(productGroupsCachePrefix());
}

export function invalidateProductCursorSnapshot(documentId: string) {
  cursorSnapshotCache.delete(documentId);
}

/**
 * Server-side cursor pagination service for variant-based product groups.
 *
 * Requirements:
 * 1. Fetch at most `limit` (default: 10) product groups per page with low read quota.
 * 2. Uses Firestore startAfter / limit cursor pagination without unbounded scans or offset jumps.
 * 3. Expands groups deterministically with their constituent variants.
 * 4. Caches cursor snapshots and metadata counts to eliminate duplicate/unnecessary reads.
 */
export async function getPaginatedProductGroups({
  search = "",
  finish = "",
  size = "",
  stockStatus = "all",
  limit = 10,
  cursorDocId,
  includeCounts,
}: ProductGroupQueryOptions): Promise<ProductGroupQueryResult> {
  const cacheKey = productGroupsCacheKey({ search, finish, size, stockStatus, limit, cursorDocId, includeCounts });
  const cached = serverCache.getWithStale<ProductGroupQueryResult>(cacheKey);
  if (cached && !cached.stale) return cached.value;

  return serverCache.getOrSet(
    cacheKey,
    () => queryPaginatedProductGroups({ search, finish, size, stockStatus, limit, cursorDocId, includeCounts }),
    PRODUCT_GROUPS_TTL_MS,
    PRODUCT_GROUPS_STALE_TTL_MS
  );
}

async function queryPaginatedProductGroups({
  search = "",
  finish = "",
  size = "",
  stockStatus = "all",
  limit = 10,
  cursorDocId,
  includeCounts,
}: ProductGroupQueryOptions): Promise<ProductGroupQueryResult> {
  const db = getAdminDb();
  const productsCol = db.collection("products");

  const safeGroupLimit = Math.min(Math.max(1, limit), 50);

  // 1. Query builder
  let query: Query = productsCol;

  const trimmedSearch = normalizeProductSearch(search);
  const trimmedFinish = finish.trim().toLowerCase();
  const trimmedSize = size.trim().toLowerCase();
  const activeFacetCount = [Boolean(trimmedFinish), Boolean(trimmedSize), stockStatus !== "all"].filter(Boolean).length;
  const requiresFullFilteredScan = activeFacetCount > 1;

  if (stockStatus !== "all") {
    query = query.where("variantStockStatuses", "array-contains", stockStatus);
  } else if (trimmedFinish) {
    query = query.where("variantFinishes", "array-contains", trimmedFinish);
  } else if (trimmedSize) {
    query = query.where("variantSizes", "array-contains", trimmedSize);
  }

  if (trimmedSearch || trimmedFinish || trimmedSize) {
    query = query.orderBy("__name__", "asc");
  } else {
    // Default list view: Newest created products first
    query = query.orderBy("createdAt", "desc").orderBy("__name__", "desc");
  }

  // 2. Efficient total counts:
  // Only query counts when explicitly requested or on initial unfiltered page (cursorDocId is empty).
  // During cursor navigation, the client already preserves valid totals.
  let totalVariantsCount: number | undefined;
  let totalGroupsCount: number | undefined;

  const shouldFetchCounts = includeCounts === true || (includeCounts === undefined && !cursorDocId);

  if (shouldFetchCounts && !trimmedSearch) {
    try {
      if (!requiresFullFilteredScan && (trimmedSearch || trimmedFinish || trimmedSize || stockStatus !== "all")) {
        // For filtered queries, count matching groups via index aggregation (1 read)
        const filteredCountSnap = await query.count().get();
        totalGroupsCount = filteredCountSnap.data().count;
      } else {
        // Unfiltered catalog: check in-memory projection cache first
        const now = Date.now();
        if (cachedProductCounts && now - cachedProductCounts.timestamp < 60000) {
          totalGroupsCount = cachedProductCounts.totalGroups;
          totalVariantsCount = cachedProductCounts.totalVariants;
        } else {
          // Read metadata/product_counts projection document (1 doc read)
          const metaDoc = await db.collection("metadata").doc("product_counts").get();

          if (metaDoc.exists && typeof metaDoc.data()?.totalGroups === "number") {
            const data = metaDoc.data()!;
            const groupsNum = Number(data.totalGroups || 0);
            const variantsNum =
              typeof data.totalVariants === "number" && data.totalVariants >= groupsNum
                ? data.totalVariants
                : groupsNum;
            totalGroupsCount = groupsNum;
            totalVariantsCount = variantsNum;
          } else {
            // Fallback only if projection document is absent or uninitialized
            const countSnap = await productsCol.count().get();
            totalGroupsCount = countSnap.data().count;
            totalVariantsCount = totalGroupsCount;

            db.collection("metadata").doc("product_counts").set(
              {
                totalGroups: totalGroupsCount,
                totalVariants: totalVariantsCount,
                updatedAt: new Date(),
              },
              { merge: true }
            ).catch(() => {});
          }

          if (totalGroupsCount !== undefined && totalVariantsCount !== undefined) {
            cachedProductCounts = {
              totalGroups: totalGroupsCount,
              totalVariants: totalVariantsCount,
              timestamp: now,
            };
          }
        }
      }
    } catch {
      totalVariantsCount = undefined;
      totalGroupsCount = undefined;
    }
  }

  // 3. Cursor handling with memory snapshot cache
  if (cursorDocId && !trimmedSearch && !requiresFullFilteredScan) {
    let cursorDoc = cursorSnapshotCache.get(cursorDocId);
    if (!cursorDoc) {
      cursorDoc = await productsCol.doc(cursorDocId).get();
      if (cursorDoc.exists) {
        cursorSnapshotCache.set(cursorDocId, cursorDoc);
      }
    }
    if (cursorDoc && cursorDoc.exists) {
      query = query.startAfter(cursorDoc);
    }
  }

  // 4. Query exactly safeGroupLimit + 1 documents (11 reads max for a page of 10)
  const snapshot = trimmedSearch
    ? await serverCache.getOrSet(
        `${productGroupsCachePrefix()}search-source:${JSON.stringify({ finish: trimmedFinish, size: trimmedSize, stockStatus })}`,
        () => query.get(), PRODUCT_GROUPS_TTL_MS
      )
    : requiresFullFilteredScan
      ? await serverCache.getOrSet(
          `${productGroupsCachePrefix()}filtered-source:${JSON.stringify({ finish: trimmedFinish, size: trimmedSize, stockStatus })}`,
          () => query.get(), PRODUCT_GROUPS_TTL_MS
        )
    : await query.limit(safeGroupLimit + 1).get();

  const matchingDocs = snapshot.docs.filter((doc) => {
    const data = doc.data();
    if (trimmedSearch && !matchesProductDocument(trimmedSearch, data)) return false;
    if ((requiresFullFilteredScan || (trimmedSearch && trimmedFinish && trimmedSize)) &&
      !matchesVariantFilters(data, trimmedFinish, trimmedSize, stockStatus)) return false;
    return true;
  });
  const usesInMemoryPaging = trimmedSearch || requiresFullFilteredScan;
  if (usesInMemoryPaging && shouldFetchCounts) totalGroupsCount = matchingDocs.length;
  const cursorIndex = usesInMemoryPaging && cursorDocId ? matchingDocs.findIndex((doc) => doc.id === cursorDocId) : -1;
  const docs = usesInMemoryPaging
    ? matchingDocs.slice(cursorIndex + 1, cursorIndex + 1 + safeGroupLimit + 1)
    : matchingDocs;
  const hasMoreGroups = docs.length > safeGroupLimit;
  const pagedDocs = hasMoreGroups ? docs.slice(0, safeGroupLimit) : docs;
  for (const doc of pagedDocs) cursorSnapshotCache.set(doc.id, doc);

  // The next cursor is the last returned Firestore document's ID
  const nextCursorDocId =
    hasMoreGroups && pagedDocs.length > 0
      ? pagedDocs[pagedDocs.length - 1].id
      : null;

  const rawProducts: Product[] = [];

  const docPrimaryImageMap = new Map<string, { secure_url: string; public_id: string } | undefined>();
  for (const doc of pagedDocs) {
    const data = doc.data() || {};
    const parentImageObj =
      data.image && typeof data.image === "object" && data.image.secure_url
        ? (data.image as { secure_url: string; public_id: string })
        : typeof data.image === "string" && data.image.trim()
          ? { secure_url: data.image.trim(), public_id: "legacy" }
          : undefined;

    if (parentImageObj) {
      docPrimaryImageMap.set(doc.id, parentImageObj);
    }

    // When both finish and size are selected, Firestore filters by finish; verify size matches document
    if (trimmedFinish && trimmedSize) {
      const docSizes = Array.isArray(data.variantSizes)
        ? data.variantSizes
        : Array.isArray(data.variants)
          ? data.variants.map((v: any) => (v.size || "").trim().toLowerCase())
          : [String(data.size || "").trim().toLowerCase()];
      if (!docSizes.includes(trimmedSize)) {
        continue;
      }
    }

    // Check if document has embedded variants array (Mini Prompt 4A architecture)
    if (Array.isArray(data.variants) && data.variants.length > 0) {
      for (const v of data.variants) {
        const variantImageObj =
          v.image && typeof v.image === "object" && v.image.secure_url
            ? v.image
            : typeof v.image === "string" && v.image.trim()
              ? { secure_url: v.image.trim(), public_id: "legacy" }
              : undefined;

        rawProducts.push({
          id: v.id || `${doc.id}_${v.finish}_${v.size}`,
          name: data.name ?? "",
          finish: v.finish ?? "",
          size: v.size ?? "",
          sku: typeof v.sku === "string" && v.sku.trim() !== "" ? v.sku.trim() : undefined,
          unit: v.unit ?? data.unit ?? "PCS",
          totalUnits: Number(v.totalUnits ?? 0),
          buyingPrice: normalizeBuyingPrice(v.buyingPrice),
          netWeightPerUnit: Number(v.netWeightPerUnit ?? 0),
          grossWeightPerUnit: Number(v.grossWeightPerUnit ?? 0),
          image: variantImageObj,
          category: data.category ?? undefined,
          groupId: doc.id,
          isVariant: true,
          currentStock: v.currentStock !== undefined ? Number(v.currentStock) : Number(v.totalUnits ?? 0),
          active: v.active !== false,
        });
      }
    } else {
      // Legacy or single product document
      // The variant row for a legacy document should NOT inherit the parent's primary product image.
      // Only set variant.image if an explicit variant-level image was recorded.
      const variantImageObj =
        data.variantImage && typeof data.variantImage === "object" && data.variantImage.secure_url
          ? data.variantImage
          : typeof data.variantImage === "string" && data.variantImage.trim()
            ? { secure_url: data.variantImage.trim(), public_id: "legacy" }
            : undefined;

      rawProducts.push({
        id: doc.id,
        name: data.name ?? "",
        finish: data.finish ?? "Standard",
        size: data.size ?? "Standard",
        sku: typeof data.sku === "string" && data.sku.trim() !== "" ? data.sku.trim() : undefined,
        unit: data.unit ?? "PCS",
        totalUnits: Number(data.totalUnits ?? 0),
        buyingPrice: normalizeBuyingPrice(data.buyingPrice),
        netWeightPerUnit: Number(data.netWeightPerUnit ?? 0),
        grossWeightPerUnit: Number(data.grossWeightPerUnit ?? 0),
        image: variantImageObj,
        category: data.category ?? undefined,
        groupId: doc.id,
        isVariant: false,
        currentStock: data.currentStock !== undefined ? Number(data.currentStock) : Number(data.totalUnits ?? 0),
        active: data.active !== false,
      });
    }
  }

  // Group variants deterministically
  const rawGroups = groupProductRecords(rawProducts);

  const groups: ProductGroup[] = rawGroups.map((g) => {
    const first = g.variants[0];
    const totalUnits = g.variants.reduce((sum, v) => sum + (v.totalUnits || 0), 0);
    const currentStock = g.variants.reduce(
      (sum, v) => sum + (v.currentStock !== undefined ? v.currentStock : (v.totalUnits || 0)),
      0
    );
    // Authoritative parent document ID from constituent variants (doc.id), falling back to parent-prefixed or raw group ID
    const cleanId = (first?.groupId && !first.groupId.startsWith("name:"))
      ? first.groupId
      : (g.id.startsWith("parent:") ? g.id.slice("parent:".length) : g.id);

    let primaryImage = docPrimaryImageMap.get(cleanId);
    if (!primaryImage) {
      for (const v of g.variants) {
        if (v.groupId && docPrimaryImageMap.has(v.groupId)) {
          primaryImage = docPrimaryImageMap.get(v.groupId);
          if (primaryImage) break;
        }
      }
    }

    return {
      id: cleanId,
      name: first?.name || "Product",
      image: primaryImage || undefined,
      variants: g.variants,
      variantCount: g.variants.length,
      currentStock,
      combinedStock: currentStock,
      totalUnits,
    };
  });

  return {
    groups,
    nextCursorDocId,
    totalGroupsCount,
    totalVariantsCount,
  };
}
