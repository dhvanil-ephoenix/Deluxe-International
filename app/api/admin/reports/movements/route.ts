import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { getCachedMovementHistory, setCachedMovementHistory } from "@/lib/dashboard-cache";
import { matchesProductSearch, normalizeProductSearch } from "@/lib/product-search";
import { serverCache } from "@/lib/server-cache";

export const dynamic = "force-dynamic";

export type MovementRecordResponse = {
  id: string;
  movementId: string;
  groupId: string;
  variantId: string;
  productName: string;
  finish: string;
  size: string;
  sku: string;
  movementType: "received" | "issued" | string;
  quantity: number;
  buyingPricePerUnit?: number;
  sellingAmount?: number;
  sellingPricePerUnit?: number;
  delta: number;
  previousStock: number;
  resultingStock: number;
  reference?: string;
  note?: string;
  adminEmail?: string;
  timestamp: string | null;
};

function normalizeBuyingPrice(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0 ? numericValue : undefined;
}

async function resolveBuyingPrices(
  db: FirebaseFirestore.Firestore,
  docs: FirebaseFirestore.QueryDocumentSnapshot[]
) {
  const movementDocs = docs.filter((doc) => doc.data().movementType === "issued");
  const groupIds = Array.from(new Set(movementDocs.map((doc) => String(doc.data().groupId || "").replace(/^(parent:|name:)/, "").trim()).filter(Boolean)));
  const priceByMovementId = new Map<string, number>();
  if (!groupIds.length) return priceByMovementId;

  const productSnapshots = await db.getAll(...groupIds.map((id) => db.collection("products").doc(id)));
  const productsById = new Map(productSnapshots.filter((snapshot) => snapshot.exists).map((snapshot) => [snapshot.id, snapshot.data() || {}]));

  for (const movementDoc of movementDocs) {
    const movement = movementDoc.data();
    const snapshotPrice = normalizeBuyingPrice(movement.buyingPricePerUnit);
    if (snapshotPrice !== undefined) {
      priceByMovementId.set(movementDoc.id, snapshotPrice);
      continue;
    }

    const groupId = String(movement.groupId || "").replace(/^(parent:|name:)/, "").trim();
    const product = productsById.get(groupId);
    if (!product) continue;
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const variant = variants.find((candidate: any) => {
      if (candidate.id && candidate.id === movement.variantId) return true;
      return `${groupId}_${candidate.finish}_${candidate.size}` === movement.variantId;
    });
    const price = variants.length > 0
      ? normalizeBuyingPrice(variant?.buyingPrice)
      : normalizeBuyingPrice(product.buyingPrice);
    if (price !== undefined) priceByMovementId.set(movementDoc.id, price);
  }

  return priceByMovementId;
}

/**
 * GET /api/admin/reports/movements
 *
 * Server-side cursor paginated query for `inventory_movements`:
 * - limit: 10 records per page (reads 11 to check hasNextPage without full counts).
 * - cursor: document ID of the last item in the previous page.
 * - type: optional movement type filter ("received", "issued", "all").
 * - search: optional indexed search-prefix query (legacy records use a bounded compatibility read).
 * - startDate / endDate: optional ISO date bounds.
 * - recordedBy: optional adminEmail equality filter.
 *
 * Ordered deterministically by: `timestamp` DESC, `__name__` DESC.
 * Cost: At most limit + 1 indexed reads for projected searches; legacy searches
 * retain a bounded compatibility read until historical documents are backfilled.
 */
export async function GET(request: NextRequest) {
  try {
    try {
      await requireAdmin(request);
    } catch (authError) {
      return NextResponse.json(
        {
          error:
            authError instanceof Error
              ? authError.message
              : "Authentication required to view movement ledger.",
        },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.min(Math.max(Number(searchParams.get("limit") || 10), 1), 50);
    const cursorId = searchParams.get("cursor")?.trim() || "";
    const typeFilter = searchParams.get("type")?.trim().toLowerCase() || "all";
    const search = normalizeProductSearch(searchParams.get("search"));
    const startDate = searchParams.get("startDate")?.trim() || "";
    const endDate = searchParams.get("endDate")?.trim() || "";
    const variantId = searchParams.get("variantId")?.trim() || "";
    const groupId = searchParams.get("groupId")?.trim() || "";
    const recordedBy = searchParams.get("recordedBy")?.trim().toLowerCase() || "";
    const recordedByUid = searchParams.get("recordedByUid")?.trim() || "";
    const db = getAdminDb();
    let resolvedRecordedBy = recordedBy;
    if (recordedByUid) {
      const profile = await db.collection("users").doc(recordedByUid).get();
      let email = profile.exists && typeof profile.data()?.email === "string"
        ? String(profile.data()?.email).trim().toLowerCase()
        : "";
      if (!email) {
        try {
          email = (await getAdminAuth().getUser(recordedByUid)).email?.trim().toLowerCase() || "";
        } catch {
          email = "";
        }
      }
      resolvedRecordedBy = email || "__unknown_report_user__";
    }
    const searchMode = Boolean(search);
    const searchReadLimit = Math.min(Math.max(limit * 20, 200), 1000);
    const cacheKey = JSON.stringify({ limit, cursorId, typeFilter, search, startDate, endDate, variantId, groupId, recordedBy: resolvedRecordedBy });
    const cached = getCachedMovementHistory<{
      items: MovementRecordResponse[];
      hasNextPage: boolean;
      nextCursor: string | null;
      count: number;
      totalCount?: number;
    }>(cacheKey);
    if (cached && !cached.stale) return NextResponse.json(cached.value);

    let query: FirebaseFirestore.Query = db.collection("inventory_movements");

    // 0. Variant and Group filters (exact matching)
    if (variantId) {
      query = query.where("variantId", "==", variantId);
    }
    if (groupId) {
      query = query.where("groupId", "==", groupId);
    }
    if (resolvedRecordedBy) {
      query = query.where("adminEmail", "==", resolvedRecordedBy);
    }

    // 1. Movement type filter
    if (typeFilter === "received" || typeFilter === "in") {
      query = query.where("movementType", "==", "received");
    } else if (typeFilter === "issued" || typeFilter === "out") {
      query = query.where("movementType", "==", "issued");
    } else if (typeFilter === "catalog" || typeFilter === "deleted" || typeFilter === "audit") {
      query = query.where("movementType", "in", ["product_deleted", "variant_deleted", "product_updated", "product_created", "variant_added"]);
    }

    // 2. Date filters if specified
    if (startDate) {
      const parsedStart = new Date(startDate);
      if (!isNaN(parsedStart.getTime())) {
        query = query.where("timestamp", ">=", parsedStart);
      }
    }

    if (endDate) {
      const parsedEnd = new Date(endDate);
      if (!isNaN(parsedEnd.getTime())) {
        // Date-only values represent a local calendar day; explicit ISO timestamps
        // already contain their complete boundary and must not be shifted.
        if (!endDate.includes("T")) parsedEnd.setHours(23, 59, 59, 999);
        query = query.where("timestamp", "<=", parsedEnd);
      }
    }

    if (searchMode) {
      const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
      const sourceKey = `dashboard-movement-history:${projectId}:search-source:${JSON.stringify({ typeFilter, startDate, endDate, variantId, groupId, recordedBy: resolvedRecordedBy })}`;
      const source = await serverCache.getOrSet(sourceKey, () => query.orderBy("timestamp", "desc").orderBy("__name__", "desc").get(), 15_000);
      const matches = source.docs.filter((doc) => {
        const d = doc.data();
        return matchesProductSearch(search, d.productName, d.finish, d.size, d.sku, d.reference, d.note);
      });
      const cursorIndex = cursorId ? matches.findIndex((doc) => doc.id === cursorId) : -1;
      const page = matches.slice(cursorIndex + 1, cursorIndex + 1 + limit);
      const buyingPrices = await resolveBuyingPrices(db, page);
      const items: MovementRecordResponse[] = page.map((doc) => {
        const d = doc.data();
        const timestamp = d.timestamp;
        return {
          id: doc.id, movementId: d.movementId || doc.id, groupId: d.groupId || "", variantId: d.variantId || "",
          productName: d.productName || "Unknown Product", finish: d.finish || "—", size: d.size || "—", sku: d.sku || "",
          movementType: d.movementType || "received", quantity: Number(d.quantity ?? 0), buyingPricePerUnit: buyingPrices.get(doc.id), delta: Number(d.delta ?? 0),
          previousStock: Number(d.previousStock ?? 0), resultingStock: Number(d.resultingStock ?? 0),
          sellingAmount: d.sellingAmount === undefined ? undefined : Number(d.sellingAmount),
          sellingPricePerUnit: d.sellingPricePerUnit === undefined
            ? (d.sellingAmount !== undefined && Number(d.quantity ?? 0) > 0 ? Number(d.sellingAmount) / Number(d.quantity) : undefined)
            : Number(d.sellingPricePerUnit),
          reference: d.reference || "", note: d.note || "", adminEmail: d.adminEmail || "",
          timestamp: typeof timestamp?.toDate === "function" ? timestamp.toDate().toISOString() : timestamp instanceof Date ? timestamp.toISOString() : typeof timestamp === "string" ? timestamp : null,
        };
      });
      const hasNextPage = cursorIndex + 1 + page.length < matches.length;
      const response = { items, hasNextPage, nextCursor: hasNextPage ? page[page.length - 1].id : null, count: items.length };
      setCachedMovementHistory(cacheKey, response);
      return NextResponse.json(response);
    }

    // Keep a copy without the search projection for legacy movement documents.
    // New movement records carry searchPrefixes and can be queried directly.
    const legacySearchQuery = query;
    let usedSearchProjection = false;
    let usedLegacySearchRead = false;
    if (search) {
      query = query.where("searchPrefixes", "array-contains", search);
      usedSearchProjection = true;
    }

    // 3. Deterministic order
    query = query.orderBy("timestamp", "desc").orderBy("__name__", "desc");

    // 4. Cursor pagination (startAfter doc snapshot)
    if (cursorId) {
      const cursorDoc = await db.collection("inventory_movements").doc(cursorId).get();
      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }

    // 5. Read limit + 1 lookahead with index fallback
    let snapshot: FirebaseFirestore.QuerySnapshot;
    let pageDocs: FirebaseFirestore.QueryDocumentSnapshot[];
    let hasNextPage: boolean;

    try {
      snapshot = await query.limit(searchMode ? limit + 1 : limit + 1).get();
      // Historical records may not have the projection field yet. Use the
      // existing bounded compatibility read only when the indexed query has no
      // result, while all newly written records stay on the low-read path.
      if (search && snapshot.empty) {
        let fallbackSearchQuery = legacySearchQuery.orderBy("timestamp", "desc").orderBy("__name__", "desc");
        if (cursorId) {
          const cursorDoc = await db.collection("inventory_movements").doc(cursorId).get();
          if (cursorDoc.exists) fallbackSearchQuery = fallbackSearchQuery.startAfter(cursorDoc);
        }
        snapshot = await fallbackSearchQuery.limit(searchReadLimit).get();
        usedSearchProjection = false;
        usedLegacySearchRead = true;
      }
      hasNextPage = searchMode
        ? usedLegacySearchRead
          ? snapshot.docs.length === searchReadLimit
          : snapshot.docs.length > limit
        : snapshot.docs.length > limit;
      pageDocs = searchMode
        ? snapshot.docs.slice(0, limit)
        : hasNextPage ? snapshot.docs.slice(0, limit) : snapshot.docs;
    } catch (queryError: any) {
      if (
        (queryError?.code === 9 || String(queryError?.message || "").includes("requires an index")) &&
        typeFilter !== "all"
      ) {
        // Fallback: query by timestamp and filter type in-memory
        let fallbackQuery: FirebaseFirestore.Query = db.collection("inventory_movements");
        if (variantId) fallbackQuery = fallbackQuery.where("variantId", "==", variantId);
        if (groupId) fallbackQuery = fallbackQuery.where("groupId", "==", groupId);
        if (resolvedRecordedBy) fallbackQuery = fallbackQuery.where("adminEmail", "==", resolvedRecordedBy);
        if (startDate) {
          const parsedStart = new Date(startDate);
          if (!isNaN(parsedStart.getTime())) fallbackQuery = fallbackQuery.where("timestamp", ">=", parsedStart);
        }
        if (endDate) {
          const parsedEnd = new Date(endDate);
          if (!isNaN(parsedEnd.getTime())) {
            if (!endDate.includes("T")) parsedEnd.setHours(23, 59, 59, 999);
            fallbackQuery = fallbackQuery.where("timestamp", "<=", parsedEnd);
          }
        }
        fallbackQuery = fallbackQuery.orderBy("timestamp", "desc").orderBy("__name__", "desc");
        if (cursorId) {
          const cursorDoc = await db.collection("inventory_movements").doc(cursorId).get();
          if (cursorDoc.exists) fallbackQuery = fallbackQuery.startAfter(cursorDoc);
        }
        const broadSnap = await fallbackQuery.limit(searchMode ? searchReadLimit : limit * 3).get();
        const filteredDocs = broadSnap.docs.filter((doc) => {
          const d = doc.data();
          const t = String(d.movementType || "").toLowerCase();
          const ref = String(d.reference || "").toLowerCase();
          const delta = Number(d.delta ?? 0);
          const isDel = t.includes("delete") || ref.includes("delete");
          const isCatEdit = t === "product_updated" || ref.includes("edit");

          if (typeFilter === "catalog" || typeFilter === "deleted" || typeFilter === "audit") {
            return isDel || isCatEdit;
          }
          if (typeFilter === "received" || typeFilter === "in") {
            if (isDel || isCatEdit) return false;
            return (
              t === "received" ||
              t === "variant_added" ||
              t === "product_created" ||
              t === "initial_stock" ||
              t.includes("in") ||
              t.includes("initial") ||
              delta > 0
            );
          }
          if (typeFilter === "issued" || typeFilter === "out") {
            if (isDel || isCatEdit) return false;
            return t === "issued" || t.includes("out") || t.includes("sale") || delta < 0;
          }
          return true;
        });
        hasNextPage = searchMode
          ? broadSnap.docs.length === searchReadLimit
          : filteredDocs.length > limit;
        pageDocs = searchMode
          ? filteredDocs
          : hasNextPage ? filteredDocs.slice(0, limit) : filteredDocs;
      } else {
        throw queryError;
      }
    }

    const buyingPrices = await resolveBuyingPrices(db, pageDocs);
    const items: MovementRecordResponse[] = pageDocs.map((doc) => {
      const d = doc.data();
      let isoTimestamp: string | null = null;
      if (d.timestamp) {
        if (typeof d.timestamp.toDate === "function") {
          isoTimestamp = d.timestamp.toDate().toISOString();
        } else if (d.timestamp instanceof Date) {
          isoTimestamp = d.timestamp.toISOString();
        } else if (typeof d.timestamp === "string") {
          isoTimestamp = d.timestamp;
        }
      }

      return {
        id: doc.id,
        movementId: d.movementId || doc.id,
        groupId: d.groupId || "",
        variantId: d.variantId || "",
        productName: d.productName || "Unknown Product",
        finish: d.finish || "—",
        size: d.size || "—",
        sku: d.sku || "",
        movementType: d.movementType || "received",
        quantity: Number(d.quantity ?? 0),
        buyingPricePerUnit: buyingPrices.get(doc.id),
        delta: Number(d.delta ?? 0),
        previousStock: Number(d.previousStock ?? 0),
        resultingStock: Number(d.resultingStock ?? 0),
        sellingAmount: d.sellingAmount === undefined ? undefined : Number(d.sellingAmount),
        sellingPricePerUnit: d.sellingPricePerUnit === undefined
          ? (d.sellingAmount !== undefined && Number(d.quantity ?? 0) > 0 ? Number(d.sellingAmount) / Number(d.quantity) : undefined)
          : Number(d.sellingPricePerUnit),
        reference: d.reference || "",
        note: d.note || "",
        adminEmail: d.adminEmail || "",
        timestamp: isoTimestamp,
      };
    });

    // Client-side text filter on the page slice if search is specified
    const filteredItems = search && !usedSearchProjection
      ? items.filter(
          (m) =>
            m.productName.toLowerCase().includes(search) ||
            m.finish.toLowerCase().includes(search) ||
            m.size.toLowerCase().includes(search) ||
            (m.reference && m.reference.toLowerCase().includes(search))
        )
      : items;

    const visibleItems = searchMode ? filteredItems.slice(0, limit) : filteredItems;
    if (searchMode) {
      hasNextPage = hasNextPage || filteredItems.length > limit;
    }

    // Count projection using Firestore aggregation count() (consumes 1 index read, no doc download)
    // Only calculate count on initial page (when cursorId is empty)
    let totalCount: number | undefined;
    if (!cursorId && !searchMode) {
      try {
        let countQuery: FirebaseFirestore.Query = db.collection("inventory_movements");
        if (variantId) {
          countQuery = countQuery.where("variantId", "==", variantId);
        }
        if (groupId) {
          countQuery = countQuery.where("groupId", "==", groupId);
        }
      if (resolvedRecordedBy) {
        countQuery = countQuery.where("adminEmail", "==", resolvedRecordedBy);
        }
        if (typeFilter === "received" || typeFilter === "in") {
          countQuery = countQuery.where("movementType", "==", "received");
        } else if (typeFilter === "issued" || typeFilter === "out") {
          countQuery = countQuery.where("movementType", "==", "issued");
        } else if (typeFilter === "catalog" || typeFilter === "deleted" || typeFilter === "audit") {
          countQuery = countQuery.where("movementType", "in", ["product_deleted", "variant_deleted", "product_updated", "product_created", "variant_added"]);
        }
        if (startDate) {
          const parsedStart = new Date(startDate);
          if (!isNaN(parsedStart.getTime())) {
            countQuery = countQuery.where("timestamp", ">=", parsedStart);
          }
        }
        if (endDate) {
          const parsedEnd = new Date(endDate);
          if (!isNaN(parsedEnd.getTime())) {
            if (!endDate.includes("T")) parsedEnd.setHours(23, 59, 59, 999);
            countQuery = countQuery.where("timestamp", "<=", parsedEnd);
          }
        }
        const countSnap = await countQuery.count().get();
        totalCount = countSnap.data().count;
      } catch {
        totalCount = undefined;
      }
    }

    const nextCursor =
      hasNextPage && visibleItems.length > 0
        ? visibleItems[visibleItems.length - 1].id
        : null;

    const response = {
      items: visibleItems,
      hasNextPage,
      nextCursor,
      count: visibleItems.length,
      totalCount,
    };
    setCachedMovementHistory(cacheKey, response);
    return NextResponse.json(response);
  } catch (error) {
    console.error("Failed to fetch movement history:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to query movement history ledger.",
      },
      { status: 500 }
    );
  }
}
