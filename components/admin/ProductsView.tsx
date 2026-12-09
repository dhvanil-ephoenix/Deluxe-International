"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  Clock3,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FilterX,
  ImagePlus,
  Layers,
  Loader2,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { CursorPagination } from "./CursorPagination";
import { ProductGroupModal } from "./ProductGroupModal";
import { AddVariantModal } from "./AddVariantModal";
import { VariantHistoryModal } from "./VariantHistoryModal";
import { AdminModalBackdrop } from "./AdminModalBackdrop";
import { SafeProductImage } from "./SafeProductImage";
import FilterDropdown, { getFilterDropdownWidthStyle } from "./FilterDropdown";
import { TableSkeleton } from "./Skeleton";
import { ProductGroup, ProductVariant } from "@/lib/validation";
import { getOrFetchClient, readClientCache, refreshClientCache, readPageState, writePageState, invalidateClientCache } from "@/lib/client-cache";
import { PageHeader } from "./PageHeader";
import { SuccessToast } from "./SuccessToast";

type GroupsApiResponse = {
  groups: ProductGroup[];
  nextCursorDocId: string | null;
  totalGroupsCount?: number;
  totalVariantsCount?: number;
  error?: string;
};

type ProductQueryKeyOptions = {
  targetPageNum: number;
  cursor?: string;
  limit: number;
  search: string;
  finish: string;
  size: string;
  stockStatus?: "all" | "in-stock" | "low" | "out";
};

function formatBuyingPrice(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? `₹${value.toFixed(2)}`
    : "—";
}

function productQueryCacheKey({ targetPageNum, cursor, limit, search, finish, size, stockStatus }: ProductQueryKeyOptions) {
  return `products:page:${JSON.stringify({
    targetPageNum,
    cursor: cursor || "root",
    limit,
    search: search.trim(),
    finish: finish.trim(),
    size: size.trim(),
    stockStatus: stockStatus || "all",
  })}`;
}

function matchesStockStatus(stock: number, status: "all" | "in-stock" | "low" | "out") {
  // FilterDropdown represents its all option as an empty value; treat both
  // representations as unfiltered so persisted state cannot narrow results.
  if (!status || status === "all") return true;
  if (status === "in-stock") return stock >= 10;
  if (status === "low") return stock > 0 && stock < 10;
  return stock === 0;
}

function getStockStatusBadge(stock: number) {
  if (stock === 0) return { label: "Out of Stock", className: "bg-red-50 text-red-700" };
  if (stock < 10) return { label: "Low Stock", className: "bg-amber-50 text-amber-700" };
  return { label: "In Stock", className: "bg-emerald-50 text-emerald-700" };
}

export function ProductsView() {
  const savedState = readPageState<{ search: string; finish: string; size: string; stockStatus: "all" | "in-stock" | "low" | "out"; currentPage: number; pageSize: number; cursorHistory: (string | undefined)[]; expandedProductId: string | null }>("products:state");
  const savedData = readPageState<{ groups?: ProductGroup[]; nextCursor?: string | null }>("products:lastData");
  const initialGroups = Array.isArray(savedData?.groups) ? savedData.groups : [];
  const [groups, setGroups] = useState<ProductGroup[]>(initialGroups);
  const [loading, setLoading] = useState<boolean>(initialGroups.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ProductGroup | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [addVariantModalOpen, setAddVariantModalOpen] = useState(false);
  const [addVariantTargetGroup, setAddVariantTargetGroup] = useState<ProductGroup | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{
    group: ProductGroup;
    variant: ProductVariant;
  } | null>(null);

  // Deletion Confirmation Dialog State
  const [deleteTarget, setDeleteTarget] = useState<
    | { type: "variant"; group: ProductGroup; variantId: string; finish: string; size: string }
    | { type: "group"; group: ProductGroup }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // Single expanded product ID tracking: only ONE product's variants section can remain open at a time
  const [expandedProductId, setExpandedProductId] = useState<string | null>(savedState?.expandedProductId ?? null);

  // Search and Filter controls
  const [search, setSearch] = useState<string>(savedState?.search ?? "");
  const [finish, setFinish] = useState<string>(savedState?.finish ?? "");
  const [size, setSize] = useState<string>(savedState?.size ?? "");
  const [stockStatus, setStockStatus] = useState<"all" | "in-stock" | "low" | "out">(
    savedState?.stockStatus || "all"
  );
  const hasActiveFilters = Boolean(search.trim() || finish || size || stockStatus !== "all");

  // Dynamic filter options fetched from Firestore via /api/products/filters
  const [availableFinishes, setAvailableFinishes] = useState<string[]>([]);
  const [availableSizes, setAvailableSizes] = useState<string[]>([]);
  const [filtersLoading, setFiltersLoading] = useState<boolean>(true);

  const loadFilterOptions = useCallback(async () => {
    try {
      const cached = readClientCache<{ finishes?: string[]; sizes?: string[] }>("catalog:filters");
      if (cached) {
        if (Array.isArray(cached.value.finishes)) setAvailableFinishes(cached.value.finishes);
        if (Array.isArray(cached.value.sizes)) setAvailableSizes(cached.value.sizes);
        setFiltersLoading(false);
        if (!cached.stale) return;
      } else setFiltersLoading(true);
      const data = await refreshClientCache("catalog:filters", async () => {
        const res = await fetch("/api/products/filters", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load filter options");
        return res.json();
      }, 60_000, 300_000);
      if (Array.isArray(data.finishes)) {
        setAvailableFinishes(data.finishes);
      }
      if (Array.isArray(data.sizes)) {
        setAvailableSizes(data.sizes);
      }
    } catch (err) {
      console.error("Failed to load filter options:", err);
    } finally {
      setFiltersLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFilterOptions();
  }, [loadFilterOptions]);

  // Cleanly reset selected finish if deleted or no longer available in catalog
  useEffect(() => {
    if (finish && availableFinishes.length > 0 && !availableFinishes.includes(finish)) {
      setFinish("");
    }
  }, [availableFinishes, finish]);

  // Cleanly reset selected size if deleted or no longer available in catalog
  useEffect(() => {
    if (size && availableSizes.length > 0 && !availableSizes.includes(size)) {
      setSize("");
    }
  }, [availableSizes, size]);

  // Pagination state (10, 20, 50 product groups per page)
  const [currentPage, setCurrentPage] = useState<number>(savedState?.currentPage ?? 1);
  const [pageSize, setPageSize] = useState<number>(savedState?.pageSize ?? 10);
  const [nextCursor, setNextCursor] = useState<string | null>(savedData?.nextCursor ?? null);
  const [totalGroupsCount, setTotalGroupsCount] = useState<number | undefined>(undefined);
  const [totalVariantsCount, setTotalVariantsCount] = useState<number | undefined>(undefined);

  // Stack of cursors for safe bidirectional browsing without offset scans
  const [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>(savedState?.cursorHistory ?? [undefined]);
  // Client memory cache for visited pages to eliminate refetch reads on back navigation
  const pageCacheRef = useRef<Map<number, { groups: ProductGroup[]; nextCursor: string | null }>>(new Map());
  const requestVersionRef = useRef(0);

  useEffect(() => {
    writePageState("products:state", { search, finish, size, stockStatus, currentPage, pageSize, cursorHistory, expandedProductId });
  }, [search, finish, size, stockStatus, currentPage, pageSize, cursorHistory, expandedProductId]);

  const toggleGroup = (groupId: string) => {
    setExpandedProductId((prev) => (prev === groupId ? null : groupId));
  };

  const filteredGroups = useMemo(() => groups
    .map((group) => {
      const visibleVariants = group.variants.filter((variant) =>
        matchesStockStatus(Number(variant.currentStock ?? variant.totalUnits ?? 0), stockStatus) &&
        (!finish || variant.finish.trim().toLowerCase() === finish.trim().toLowerCase()) &&
        (!size || variant.size.trim().toLowerCase() === size.trim().toLowerCase())
      );
      const visibleStock = visibleVariants.reduce(
        (sum, variant) => sum + Number(variant.currentStock ?? variant.totalUnits ?? 0),
        0
      );
      return {
        ...group,
        visibleVariants,
        variantCount: visibleVariants.length,
        currentStock: visibleStock,
        combinedStock: visibleStock,
      };
    })
    .filter((group) => group.visibleVariants.length > 0), [groups, stockStatus, finish, size]);
  const showGroupPagination = !loading && !error && filteredGroups.length > 0;

  const fetchPage = useCallback(
    async (cursor?: string, overrideLimit?: number, targetPageNum = 1, preserveContent = false) => {
      const requestVersion = ++requestVersionRef.current;
      const limitToUse = overrideLimit ?? pageSize;
      const cacheKey = productQueryCacheKey({ targetPageNum, cursor, limit: limitToUse, search, finish, size, stockStatus });
      const sharedCached = readClientCache<GroupsApiResponse>(cacheKey);
      if (sharedCached) {
        setGroups(sharedCached.value.groups || []);
        setNextCursor(sharedCached.value.nextCursorDocId);
        if (typeof sharedCached.value.totalGroupsCount === "number") setTotalGroupsCount(sharedCached.value.totalGroupsCount);
        if (typeof sharedCached.value.totalVariantsCount === "number") setTotalVariantsCount(sharedCached.value.totalVariantsCount);
        // Cached data is immediately usable. A stale refresh must not keep the page in its initial loading state.
        setLoading(false);
        if (!sharedCached.stale) return;
      }
      // Check client page cache first
      if (pageCacheRef.current.has(targetPageNum)) {
        const cached = pageCacheRef.current.get(targetPageNum)!;
        setGroups(cached.groups);
        setNextCursor(cached.nextCursor);
        setLoading(false);
        return;
      }

      if (!preserveContent && !sharedCached) setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        if (finish.trim()) params.set("finish", finish.trim());
        if (size.trim()) params.set("size", size.trim());
        if (stockStatus !== "all") params.set("stockStatus", stockStatus);
        params.set("limit", String(limitToUse));
        params.set("page", String(targetPageNum));
        if (cursor) params.set("cursor", cursor);
        if (cursor || targetPageNum > 1) {
          params.set("includeCounts", "false");
        }

        const requestPromise = getOrFetchClient(cacheKey, () => fetch(`/api/products?${params.toString()}`, { cache: "no-store" }).then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}: Failed to fetch product groups.`);
          }
          return res.json();
        }), 30_000, 120_000);

        const data: GroupsApiResponse = await requestPromise;
        if (requestVersion !== requestVersionRef.current) return;
        const loadedGroups = data.groups || [];
        writePageState("products:lastData", { groups: loadedGroups, nextCursor: data.nextCursorDocId });
        setGroups(loadedGroups);
        setNextCursor(data.nextCursorDocId);
        if (typeof data.totalGroupsCount === "number") setTotalGroupsCount(data.totalGroupsCount);
        if (typeof data.totalVariantsCount === "number") setTotalVariantsCount(data.totalVariantsCount);

        // Update cursor history so next page cursor is immediately known
        if (data.nextCursorDocId) {
          setCursorHistory((prev) => {
            const nextStack = [...prev];
            nextStack[targetPageNum] = data.nextCursorDocId || undefined;
            return nextStack;
          });
        }

        // Cache page data in memory
        pageCacheRef.current.set(targetPageNum, {
          groups: loadedGroups,
          nextCursor: data.nextCursorDocId,
        });
      } catch (err) {
        if (requestVersion !== requestVersionRef.current) return;
        setError(err instanceof Error ? err.message : "Unable to load products catalog.");
        setGroups([]);
      } finally {
        if (requestVersion === requestVersionRef.current) setLoading(false);
      }
    },
    [search, finish, size, stockStatus, pageSize]
  );

  // Reset pagination and cache when search or filters change
  const handleApplyFilter = () => {
    pageCacheRef.current.clear();
    setTotalGroupsCount(undefined);
    setTotalVariantsCount(undefined);
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedProductId(null);
    fetchPage(undefined, undefined, 1);
  };

  const handleClearFilters = () => {
    pageCacheRef.current.clear();
    setSearch("");
    setFinish("");
    setSize("");
    setStockStatus("all");
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedProductId(null);
  };

  useEffect(() => {
    const handler = setTimeout(() => {
      handleApplyFilter();
    }, 300);
    return () => clearTimeout(handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, finish, size, stockStatus]);

  const handleSelectPage = async (targetPage: number) => {
    if (targetPage === currentPage || targetPage < 1 || loading) return;

    // Check client page cache first
    if (pageCacheRef.current.has(targetPage)) {
      const cached = pageCacheRef.current.get(targetPage)!;
      setCurrentPage(targetPage);
      setGroups(cached.groups);
      setNextCursor(cached.nextCursor);
      setExpandedProductId(null);
      return;
    }

    // If starting cursor for targetPage is already cached in cursorHistory:
    const targetCursor = cursorHistory[targetPage - 1];
    if (targetPage === 1 || targetCursor !== undefined) {
      setCurrentPage(targetPage);
      setExpandedProductId(null);
      fetchPage(targetCursor, undefined, targetPage);
      return;
    }

    // If targetPage is beyond known cursors, resolve intervening pages sequentially:
    setLoading(true);
    setError(null);
    try {
      let currentKnownPage = cursorHistory.length;
      let activeCursor = cursorHistory[currentKnownPage - 1];
      const updatedHistory = [...cursorHistory];
      let lastFetchedGroups: ProductGroup[] = [];
      let lastNextCursor: string | null = null;

      while (currentKnownPage < targetPage) {
        const resolvingPage = currentKnownPage + 1;
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        if (finish.trim()) params.set("finish", finish.trim());
        if (size.trim()) params.set("size", size.trim());
        if (stockStatus !== "all") params.set("stockStatus", stockStatus);
        params.set("limit", String(pageSize));
        params.set("page", String(resolvingPage));
        params.set("includeCounts", "false");
        if (activeCursor) params.set("cursor", activeCursor);

        const cacheKey = productQueryCacheKey({ targetPageNum: resolvingPage, cursor: activeCursor, limit: pageSize, search, finish, size, stockStatus });
        const data = await getOrFetchClient(cacheKey, async () => {
          const res = await fetch(`/api/products?${params.toString()}`, { cache: "no-store" });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}: Failed resolving page ${currentKnownPage + 1}.`);
          }
          return res.json() as Promise<GroupsApiResponse>;
        }, 30_000, 120_000);
        const nextDocCursor = data.nextCursorDocId || undefined;
        updatedHistory[currentKnownPage] = nextDocCursor;
        activeCursor = nextDocCursor;
        currentKnownPage++;

        lastFetchedGroups = data.groups || [];
        lastNextCursor = data.nextCursorDocId;

        // Cache resolved page in memory
        pageCacheRef.current.set(currentKnownPage, {
          groups: lastFetchedGroups,
          nextCursor: lastNextCursor,
        });

        if (!data.nextCursorDocId && currentKnownPage < targetPage) {
          // No more pages in collection
          break;
        }
      }

      setCursorHistory(updatedHistory);
      const actualTargetPage = Math.min(targetPage, currentKnownPage);
      setCurrentPage(actualTargetPage);
      setGroups(lastFetchedGroups);
      setNextCursor(lastNextCursor);
      setExpandedProductId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to navigate to target page.");
    } finally {
      setLoading(false);
    }
  };

  const handleNextPage = () => {
    if (!nextCursor) return;
    const nextPage = currentPage + 1;
    setCursorHistory((prev) => {
      const nextStack = [...prev];
      nextStack[currentPage] = nextCursor;
      return nextStack;
    });
    setCurrentPage(nextPage);
    setExpandedProductId(null);
    fetchPage(nextCursor, undefined, nextPage);
  };

  const handlePrevPage = () => {
    if (currentPage <= 1) return;
    const prevPage = currentPage - 1;
    const prevCursor = cursorHistory[prevPage - 1];
    setCurrentPage(prevPage);
    setExpandedProductId(null);
    fetchPage(prevCursor, undefined, prevPage);
  };

  const handlePageSizeChange = (newPageSize: number) => {
    if (newPageSize === pageSize) return;
    pageCacheRef.current.clear();
    setPageSize(newPageSize);
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedProductId(null);
    fetchPage(undefined, newPageSize, 1);
  };

  const confirmDeleteAction = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);

    try {
      const url =
        deleteTarget.type === "variant"
          ? `/api/products/${deleteTarget.group.id}?variantId=${encodeURIComponent(deleteTarget.variantId)}`
          : `/api/products/${deleteTarget.group.id}`;

      const res = await fetch(url, { method: "DELETE" });
      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(body.error || "Failed to execute delete operation.");
      }

      const successMsg =
        deleteTarget.type === "variant"
          ? `Variant "${deleteTarget.finish} / ${deleteTarget.size}" was deleted.`
          : `Product group "${deleteTarget.group.name}" was deleted.`;

      setSuccessMessage(successMsg);
      invalidateClientCache("products:");
      invalidateClientCache("inventory:");
      invalidateClientCache("dashboard:");
      setDeleteTarget(null);

      if (deleteTarget.type === "variant") {
        const targetVariantId = deleteTarget.variantId;
        const targetGroupId = deleteTarget.group.id;
        const isGroupDeleted = Boolean(body.groupDeleted);

        if (isGroupDeleted) {
          // If the last variant was deleted and the group was retired
          setGroups((prev) => prev.filter((g) => g.id !== targetGroupId));
          pageCacheRef.current.forEach((cached) => {
            cached.groups = cached.groups.filter((g) => g.id !== targetGroupId);
          });
          if (expandedProductId === targetGroupId) {
            setExpandedProductId(null);
          }
          setTotalGroupsCount((prev) => (typeof prev === "number" ? Math.max(0, prev - 1) : prev));
          setTotalVariantsCount((prev) => (typeof prev === "number" ? Math.max(0, prev - 1) : prev));

          if (groups.length <= 1 && currentPage > 1) {
            const prevPage = currentPage - 1;
            setCurrentPage(prevPage);
            fetchPage(cursorHistory[prevPage - 1], undefined, prevPage);
          }
        } else {
          // Update ONLY that parent product in the existing React state
          setGroups((prevGroups) =>
            prevGroups.map((group) => {
              const isMatch =
                group.id === targetGroupId ||
                group.variants.some((v) => v.groupId === targetGroupId || v.id === targetVariantId);
              if (!isMatch) return group;

              const remainingVariants = group.variants.filter((v) => v.id !== targetVariantId);
              const authoritativeCount =
                typeof body.updatedVariantCount === "number"
                  ? body.updatedVariantCount
                  : remainingVariants.length;
              const authoritativeStock =
                typeof body.updatedCombinedStock === "number"
                  ? body.updatedCombinedStock
                  : remainingVariants.reduce(
                    (sum, v) =>
                      sum + Number(v.currentStock !== undefined ? v.currentStock : (v.totalUnits || 0)),
                    0
                  );
              const authoritativeUnits =
                typeof body.updatedTotalUnits === "number"
                  ? body.updatedTotalUnits
                  : remainingVariants.reduce((sum, v) => sum + Number(v.totalUnits || 0), 0);

              return {
                ...group,
                variants: remainingVariants,
                variantCount: authoritativeCount,
                currentStock: authoritativeStock,
                combinedStock: authoritativeStock,
                totalUnits: authoritativeUnits,
              };
            })
          );

          // Update ONLY that parent product in client-side page cache without invalidating or refetching
          pageCacheRef.current.forEach((cached) => {
            cached.groups = cached.groups.map((group) => {
              const isMatch =
                group.id === targetGroupId ||
                group.variants.some((v) => v.groupId === targetGroupId || v.id === targetVariantId);
              if (!isMatch) return group;

              const remainingVariants = group.variants.filter((v) => v.id !== targetVariantId);
              const authoritativeCount =
                typeof body.updatedVariantCount === "number"
                  ? body.updatedVariantCount
                  : remainingVariants.length;
              const authoritativeStock =
                typeof body.updatedCombinedStock === "number"
                  ? body.updatedCombinedStock
                  : remainingVariants.reduce(
                    (sum, v) =>
                      sum + Number(v.currentStock !== undefined ? v.currentStock : (v.totalUnits || 0)),
                    0
                  );
              const authoritativeUnits =
                typeof body.updatedTotalUnits === "number"
                  ? body.updatedTotalUnits
                  : remainingVariants.reduce((sum, v) => sum + Number(v.totalUnits || 0), 0);

              return {
                ...group,
                variants: remainingVariants,
                variantCount: authoritativeCount,
                currentStock: authoritativeStock,
                combinedStock: authoritativeStock,
                totalUnits: authoritativeUnits,
              };
            });
          });

          // Decrement totalVariantsCount in local state without any network call
          setTotalVariantsCount((prev) => (typeof prev === "number" ? Math.max(0, prev - 1) : prev));
          // Zero refetches: do not call fetchPage, do not clear pageCache, preserve expanded product
        }
      } else {
        // Group-level deletion
        const targetGroupId = deleteTarget.group.id;
        setGroups((prev) => prev.filter((g) => g.id !== targetGroupId));
        pageCacheRef.current.forEach((cached) => {
          cached.groups = cached.groups.filter((g) => g.id !== targetGroupId);
        });
        if (expandedProductId === targetGroupId) {
          setExpandedProductId(null);
        }
        setTotalGroupsCount((prev) => (typeof prev === "number" ? Math.max(0, prev - 1) : prev));
        setTotalVariantsCount((prev) =>
          typeof prev === "number" ? Math.max(0, prev - deleteTarget.group.variantCount) : prev
        );

        if (groups.length <= 1 && currentPage > 1) {
          const prevPage = currentPage - 1;
          setCurrentPage(prevPage);
          fetchPage(cursorHistory[prevPage - 1], undefined, prevPage);
        }
      }

      // Revalidate filter options in case the last variant using a finish or size was removed
      loadFilterOptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Deletion failed.");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleVariantAdded = (
    newVariantsOrSingle: ProductVariant | ProductVariant[],
    meta: {
      groupId: string;
      totalVariants: number;
      combinedStock: number;
      totalUnits: number;
      message?: string;
    }
  ) => {
    const variantsList: ProductVariant[] = Array.isArray(newVariantsOrSingle)
      ? newVariantsOrSingle
      : [newVariantsOrSingle];

    const addedStock = variantsList.reduce(
      (sum, v) => sum + Number(v.currentStock !== undefined ? v.currentStock : (v.totalUnits || 0)),
      0
    );
    const addedUnits = variantsList.reduce((sum, v) => sum + Number(v.totalUnits || 0), 0);

    // 1. Immediately update local state for the affected product group
    setGroups((prevGroups) =>
      prevGroups.map((group) => {
        const isTargetGroup =
          group.id === meta.groupId ||
          group.variants.some((v) => v.groupId === meta.groupId || v.id === meta.groupId);

        if (!isTargetGroup) return group;

        const mappedVariants: ProductVariant[] = variantsList.map((nv) => ({
          ...nv,
          name: group.name,
          groupId: meta.groupId,
          isVariant: true,
        }));

        const updatedVariants = [...group.variants, ...mappedVariants];

        return {
          ...group,
          variants: updatedVariants,
          variantCount: meta.totalVariants ?? updatedVariants.length,
          combinedStock: meta.combinedStock ?? (group.currentStock + addedStock),
          currentStock: meta.combinedStock ?? (group.currentStock + addedStock),
          totalUnits: meta.totalUnits ?? (group.totalUnits + addedUnits),
        };
      })
    );

    // 2. Update pageCacheRef across cached pages
    pageCacheRef.current.forEach((cached) => {
      cached.groups = cached.groups.map((group) => {
        const isTargetGroup =
          group.id === meta.groupId ||
          group.variants.some((v) => v.groupId === meta.groupId || v.id === meta.groupId);

        if (!isTargetGroup) return group;

        const mappedVariants: ProductVariant[] = variantsList.map((nv) => ({
          ...nv,
          name: group.name,
          groupId: meta.groupId,
          isVariant: true,
        }));

        const updatedVariants = [...group.variants, ...mappedVariants];

        return {
          ...group,
          variants: updatedVariants,
          variantCount: meta.totalVariants ?? updatedVariants.length,
          combinedStock: meta.combinedStock ?? (group.currentStock + addedStock),
          currentStock: meta.combinedStock ?? (group.currentStock + addedStock),
          totalUnits: meta.totalUnits ?? (group.totalUnits + addedUnits),
        };
      });
    });

    // 3. Increment totalVariantsCount if defined
    setTotalVariantsCount((prev) => (typeof prev === "number" ? prev + variantsList.length : prev));

    // 4. Automatically expand product so the new variant is visible immediately
    setExpandedProductId(meta.groupId || (addVariantTargetGroup ? addVariantTargetGroup.id : null));

    // 5. Success banner
    setSuccessMessage(
      meta.message ||
      (variantsList.length === 1
        ? `Variant "${variantsList[0].finish} / ${variantsList[0].size}" added successfully.`
        : `${variantsList.length} variants added successfully.`)
    );
    invalidateClientCache("products:");
    invalidateClientCache("inventory:");
    invalidateClientCache("dashboard:");

    // Refresh filter options to make new finish or size immediately available in dropdowns
    loadFilterOptions();
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <PageHeader eyebrow="PRODUCT MANAGEMENT" title="Products" subtitle="Manage your product catalog, variants and product details." icon={Package} actions={<div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <Link
            href="/admin/import"
            className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-3.5 py-2 text-xs font-semibold text-ink shadow-card hover:bg-page hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors min-h-[36px]"
          >
            <FileSpreadsheet size={16} className="text-primary" />
            <span>Import Products</span>
          </Link>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-control bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors min-h-[36px]"
            onClick={() => {
              setEditingGroup(null);
              setSelectedVariantId(null);
              setModalOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Add Product</span>
          </button>
        </div>} />

      <SuccessToast message={successMessage} onClose={() => setSuccessMessage(null)} />

      {/* Filter and Search Bar */}
      <div className="rounded-card border border-border bg-surface p-4 shadow-card">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center lg:gap-3">
          {/* Search input */}
          <div className="relative lg:flex-1 lg:min-w-[280px] lg:max-w-[320px]">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by product name..."
              className="h-9 w-full rounded-control border border-border bg-white pl-9 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>

          {/* Finish Filter */}
          <div
            className="w-full transition-[width] duration-150 lg:w-[115px] lg:[width:var(--filter-dropdown-width,115px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(115, "Finish", finish)}
          >
            <FilterDropdown
              value={finish}
              onChange={setFinish}
              options={availableFinishes}
              allLabel="All Finishes"
              selectedPrefix="Finish"
              allowSelectedOverflow
              ariaLabel="Filter by finish"
            />
          </div>

          {/* Size Filter */}
          <div
            className="w-full transition-[width] duration-150 lg:w-[100px] lg:[width:var(--filter-dropdown-width,100px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(100, "Size", size)}
          >
            <FilterDropdown
              value={size}
              onChange={setSize}
              options={availableSizes}
              allLabel="All Sizes"
              selectedPrefix="Size"
              allowSelectedOverflow
              ariaLabel="Filter by size"
            />
          </div>

          <div
            className="w-full transition-[width] duration-150 lg:w-[100px] lg:[width:var(--filter-dropdown-width,100px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(100, "Stock", stockStatus !== "all" ? (stockStatus === "in-stock" ? "In Stock" : stockStatus === "low" ? "Low Stock" : "Out of Stock") : "")}
          >
            <FilterDropdown
              value={stockStatus}
              onChange={(value) => setStockStatus((value || "all") as typeof stockStatus)}
              options={[
                { value: "in-stock", label: "In Stock" },
                { value: "low", label: "Low Stock" },
                { value: "out", label: "Out of Stock" },
              ]}
              allLabel="All Stock"
              allValue="all"
              selectedPrefix="Stock"
              allowSelectedOverflow
              ariaLabel="Filter by stock status"
            />
          </div>

          {/* Action buttons */}
          {hasActiveFilters && (
            <div className="flex items-center justify-start gap-2">
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control border border-border px-3 text-xs font-medium text-ink transition-colors hover:bg-page"
              >
                <FilterX size={15} />
                <span>Clear Filters</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Table Container */}
      <div className="overflow-hidden rounded-card border border-border bg-surface shadow-card">
        {loading ? (
          <TableSkeleton rows={8} columns={5} />
        ) : error ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
              <AlertCircle size={24} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">Failed to Load Products</h3>
            <p className="mt-1 max-w-sm text-xs text-muted">{error}</p>
            <button
              type="button"
              onClick={() => fetchPage(cursorHistory[currentPage - 1])}
              className="mt-4 rounded-control border border-border bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-page shadow-sm"
            >
              Try Again
            </button>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-muted">
              <Package size={24} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">No Products Found</h3>
            <p className="mt-1 max-w-sm text-xs text-muted">
              {search || finish || size || stockStatus !== "all"
                ? "No products or variants matched your filter criteria. Try clearing search filters."
                : "No products exist in your catalog yet. Click 'Add Product' to begin."}
            </p>
          </div>
        ) : (
          <div>
            {/* Mobile & Tablet Layout: Product Cards + Expandable Variants (Screens < 1024px) */}
            <div className="lg:hidden divide-y divide-border">
              {filteredGroups.map((group) => {
                const isExpanded = expandedProductId === group.id;
                return (
                  <div
                    key={`mobile-product-card-${group.id}`}
                    className="p-3.5 sm:p-4 space-y-3 bg-surface hover:bg-page/40 transition"
                  >
                    {/* Product Card Top: Image, Name, Badges, Expand Trigger */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-11 w-11 sm:h-12 sm:w-12 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                          <SafeProductImage
                            src={group.image?.secure_url}
                            alt={group.name}
                            width={48}
                            height={48}
                          />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-xs sm:text-sm text-ink line-clamp-2">
                            {group.name}
                          </h3>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            <span className="inline-flex items-center gap-1 rounded-control bg-slate-100 px-2 py-0.5 text-[10px] sm:text-[11px] font-medium text-ink">
                              <Layers size={12} className="text-muted" />
                              <span>{group.variantCount} {group.variantCount === 1 ? "variant" : "variants"}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-control bg-blue-50 text-primary border border-blue-100 px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold tabular-nums">
                              <Package size={12} />
                              <span>{group.currentStock.toLocaleString()} units</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Quick chevron to toggle variants */}
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Collapse variants for ${group.name}` : `Expand variants for ${group.name}`}
                        onClick={() => toggleGroup(group.id)}
                        className="p-1.5 rounded-control text-muted hover:text-ink hover:bg-surface-muted transition-colors shrink-0 min-h-[32px] min-w-[32px] flex items-center justify-center cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                      </button>
                    </div>

                    {/* Product Actions Bar - Single horizontal row of icon buttons on mobile, labeled on tablet/desktop */}
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 flex-nowrap w-full">
                      {/* View / Hide Variants Toggle */}
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-label={isExpanded ? `Hide variants for ${group.name}` : `View variants for ${group.name}`}
                        title={isExpanded ? `Hide variants for ${group.name}` : `View variants for ${group.name}`}
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-control text-xs font-semibold transition-colors shrink-0 shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isExpanded
                            ? "bg-blue-50 text-primary border border-primary/30 hover:bg-blue-100"
                            : "border border-primary text-primary bg-white hover:bg-blue-50"
                          }`}
                      >
                        {isExpanded ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>

                      {/* Edit Product Action */}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroup(group);
                          setSelectedVariantId(null);
                          setModalOpen(true);
                        }}
                        aria-label={`Edit product ${group.name}`}
                        title={`Edit product ${group.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors shadow-2xs shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <Pencil size={16} className="text-muted" />
                      </button>

                      {/* Add Variant Action */}
                      <button
                        type="button"
                        onClick={() => {
                          setAddVariantTargetGroup(group);
                          setAddVariantModalOpen(true);
                        }}
                        aria-label={`Add variant to ${group.name}`}
                        title={`Add variant to ${group.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-control bg-primary text-white shadow-sm hover:bg-primary-hover transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <Plus size={16} />
                      </button>

                      {/* Delete Product Action */}
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            type: "group",
                            group,
                          })
                        }
                        aria-label={`Delete product ${group.name}`}
                        title={`Delete product ${group.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-red-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-300 transition-colors shadow-2xs shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* Expandable Variants Section */}
                    {isExpanded && (
                      <div className="rounded-control border border-border bg-slate-50/80 overflow-hidden mt-2 animate-in fade-in duration-150">
                        {/* Header to identify product while viewing variants */}
                        <div className="flex items-center justify-between border-b border-border bg-slate-100/95 backdrop-blur-sm px-3 py-2 text-xs">
                          <span className="font-bold text-[#142B4A] truncate">
                            {group.name} — Variants ({group.visibleVariants.length})
                          </span>
                          <span className="text-[10px] text-muted shrink-0 font-medium hidden sm:inline">
                            Scroll for more
                          </span>
                        </div>

                        {/* Variant Cards List: naturally expands on mobile so page scrolls normally, capped on sm+ */}
                        <div className="p-2.5 sm:p-3 space-y-2.5 sm:max-h-[460px] sm:overflow-y-auto sm:overscroll-contain">
                          {group.visibleVariants.map((variant) => (
                            <div
                              key={`variant-card-${variant.id}`}
                              className={`rounded-control border border-border bg-white p-3 space-y-2.5 shadow-2xs transition ${variant.active === false ? "bg-slate-50/80 opacity-80" : ""
                                }`}
                            >
                              {/* Variant Card Top: Image, Finish, Size, Status */}
                              <div className="flex items-start justify-between gap-2.5">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                                    <SafeProductImage
                                      src={variant.image?.secure_url}
                                      alt={`${group.name} ${variant.finish || ""} ${variant.size || ""}`}
                                      width={36}
                                      height={36}
                                      placeholderIconSize={14}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-bold text-xs text-ink">
                                        {variant.finish || "—"}
                                      </span>
                                      <span className="text-slate-300">•</span>
                                      <span className="font-medium text-xs text-slate-700">
                                        {variant.size || "—"}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {(() => {
                                  const status = getStockStatusBadge(Number(variant.currentStock ?? variant.totalUnits ?? 0));
                                  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${status.className} shrink-0`}>{status.label}</span>;
                                })()}
                              </div>

                              {/* Specs Grid: Total Units, Net Weight, Gross Weight, Buying Price */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 py-1.5 px-2 rounded-control bg-slate-50 border border-slate-100 text-center">
                                <div>
                                  <span className="block text-[10px] font-semibold text-muted uppercase">Units</span>
                                  <span className="block text-xs font-bold text-ink tabular-nums mt-0.5">
                                    {variant.totalUnits.toLocaleString()}
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[10px] font-semibold text-muted uppercase">Buying Price (₹) / Per Unit</span>
                                  <span className="block text-xs font-medium text-muted tabular-nums mt-0.5">
                                    {formatBuyingPrice(variant.buyingPrice)}
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[10px] font-semibold text-muted uppercase">Net Wt</span>
                                  <span className="block text-xs font-medium text-muted tabular-nums mt-0.5">
                                    {variant.netWeightPerUnit.toFixed(3)} kg
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[10px] font-semibold text-muted uppercase">Gross Wt</span>
                                  <span className="block text-xs font-medium text-muted tabular-nums mt-0.5">
                                    {variant.grossWeightPerUnit.toFixed(3)} kg
                                  </span>
                                </div>
                              </div>

                              {/* Variant Actions */}
                              <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                                <button
                                  type="button"
                                  onClick={() => setHistoryTarget({ group, variant })}
                                  aria-label={`View history for variant ${group.name} - ${variant.finish} / ${variant.size}`}
                                  title={`View history for ${variant.finish} / ${variant.size}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <Clock3 size={15} className="text-muted" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingGroup(group);
                                    setSelectedVariantId(variant.id);
                                    setModalOpen(true);
                                  }}
                                  aria-label={`Edit variant ${group.name} - ${variant.finish} / ${variant.size}`}
                                  title={`Edit ${group.name} - ${variant.finish} / ${variant.size}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <Pencil size={15} className="text-muted" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteTarget({
                                      type: "variant",
                                      group,
                                      variantId: variant.id,
                                      finish: variant.finish || "No finish",
                                      size: variant.size || "No size",
                                    })
                                  }
                                  aria-label={`Delete variant ${variant.finish} / ${variant.size}`}
                                  title={`Delete variant ${variant.finish} / ${variant.size}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-red-200 bg-white text-red-600 hover:bg-red-50 transition-colors shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Layout: Table + Expanded Variants Row (Screens >= 1024px) */}
            <div className="hidden lg:block overflow-x-auto max-w-full">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="bg-surface-muted border-b border-border font-semibold uppercase tracking-wider text-muted">
                  <tr>
                    <th className="w-10 sm:w-12 px-2.5 sm:px-3 py-3.5 text-center"></th>
                    <th className="px-3.5 sm:px-4 py-3.5">Product</th>
                    <th className="px-3.5 sm:px-4 py-3.5">Variants</th>
                    <th className="px-3.5 sm:px-4 py-3.5 text-right">Combined Stock</th>
                    <th className="px-3.5 sm:px-4 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredGroups.map((group) => {
                    const isExpanded = expandedProductId === group.id;
                    return (
                      <Fragment key={group.id}>
                        {/* Product Group Row */}
                        <tr
                          className={`transition-colors cursor-pointer hover:bg-page/70 ${isExpanded ? "bg-slate-50/70" : ""
                            }`}
                          onClick={() => toggleGroup(group.id)}
                        >
                          <td className="px-2.5 sm:px-3 py-3.5 text-center">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={isExpanded ? "Collapse variants" : "Expand variants"}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGroup(group.id);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-control text-muted hover:text-ink hover:bg-surface-muted transition-colors"
                            >
                              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                          </td>
                          <td className="px-3.5 sm:px-4 py-3">
                            <div className="flex items-center gap-2.5 sm:gap-3">
                              <div className="h-10 w-10 sm:h-11 sm:w-11 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                                <SafeProductImage
                                  src={group.image?.secure_url}
                                  alt={group.name}
                                  width={44}
                                  height={44}
                                />
                              </div>
                              <span className="font-semibold text-xs sm:text-sm text-ink line-clamp-2 sm:line-clamp-none">{group.name}</span>
                            </div>
                          </td>
                          <td className="px-3.5 sm:px-4 py-3 text-muted whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 rounded-control bg-slate-100 px-2 py-1 text-[11px] font-medium text-ink">
                              <Layers size={13} className="text-muted" />
                              {group.variantCount} {group.variantCount === 1 ? "variant" : "variants"}
                            </span>
                          </td>
                          <td className="px-3.5 sm:px-4 py-3 text-right font-semibold text-ink tabular-nums whitespace-nowrap">
                            {group.currentStock.toLocaleString()} units
                          </td>
                          <td className="px-3.5 sm:px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                              {/* View Variants Action */}
                              <button
                                type="button"
                                onClick={() => toggleGroup(group.id)}
                                aria-label={isExpanded ? `Hide variants for ${group.name}` : `View variants for ${group.name}`}
                                title={isExpanded ? "Hide Variants" : "View Variants"}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-primary text-primary hover:bg-blue-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                {isExpanded ? <EyeOff size={16} /> : <Eye size={16} />}
                              </button>

                              {/* Edit Product Action */}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingGroup(group);
                                  setSelectedVariantId(null);
                                  setModalOpen(true);
                                }}
                                aria-label={`Edit product ${group.name}`}
                                title={`Edit product ${group.name} and primary image`}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <Pencil size={16} className="text-muted" />
                              </button>

                              {/* Add Variant Action */}
                              <button
                                type="button"
                                onClick={() => {
                                  setAddVariantTargetGroup(group);
                                  setAddVariantModalOpen(true);
                                }}
                                aria-label={`Add variant to ${group.name}`}
                                title={`Add variant to ${group.name}`}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-control bg-primary text-white shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                              >
                                <Plus size={16} />
                              </button>

                              {/* Delete Product Action */}
                              <button
                                type="button"
                                onClick={() =>
                                  setDeleteTarget({
                                    type: "group",
                                    group,
                                  })
                                }
                                aria-label={`Delete product ${group.name}`}
                                title={`Delete product "${group.name}"`}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-red-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-300 transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Nested Variants Table when expanded */}
                        {isExpanded && (
                          <tr>
                            <td colSpan={5} className="bg-slate-50/70 p-2 sm:p-4 border-t border-b border-border">
                              <div className="overflow-x-auto rounded-card border border-border bg-surface shadow-sm max-w-full">
                                <table className="w-full min-w-[640px] sm:min-w-[720px] text-left text-xs">
                                  <thead className="bg-surface-muted border-b border-border font-semibold uppercase tracking-wider text-muted">
                                    <tr>
                                      <th className="py-2.5 pl-12 pr-3">Image</th>
                                      <th className="px-3 py-2.5">Finish</th>
                                      <th className="px-3 py-2.5">Size</th>
                                      <th className="px-3 py-2.5 text-right">Available Stock</th>
                                      <th className="px-3 py-2.5 text-right">Buying Price (₹) / Per Unit</th>
                                      <th className="px-3 py-2.5 text-right">Net Wt</th>
                                      <th className="px-3 py-2.5 text-right">Gross Wt</th>
                                      <th className="px-3 py-2.5 text-center">Stock Status</th>
                                      <th className="px-3 py-2.5 text-right">Actions</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border">
                                    {group.visibleVariants.map((variant) => (
                                      <tr
                                        key={variant.id}
                                        className={`hover:bg-page/50 transition-colors ${variant.active === false ? "bg-slate-50 text-muted" : ""
                                          }`}
                                      >
                                        <td className="py-2 pl-12 pr-3">
                                          <div className="h-9 w-9 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted shrink-0">
                                            <SafeProductImage
                                              src={variant.image?.secure_url}
                                              alt={`${group.name} ${variant.finish || ""} ${variant.size || ""}`}
                                              width={36}
                                              height={36}
                                              placeholderIconSize={14}
                                            />
                                          </div>
                                        </td>
                                        <td className="px-3 py-2 font-medium text-ink whitespace-nowrap">
                                          {variant.finish || "—"}
                                        </td>
                                        <td className="px-3 py-2 font-medium text-ink whitespace-nowrap">
                                          {variant.size || "—"}
                                        </td>
                                        <td className="px-3 py-2 text-right tabular-nums text-ink whitespace-nowrap">
                                          {Number(variant.currentStock ?? variant.totalUnits ?? 0).toLocaleString()}
                                        </td>
                                        <td className="px-3 py-2 text-right tabular-nums text-muted whitespace-nowrap">
                                          {formatBuyingPrice(variant.buyingPrice)}
                                        </td>
                                        <td className="px-3 py-2 text-right tabular-nums text-muted whitespace-nowrap">
                                          {variant.netWeightPerUnit.toFixed(3)} kg
                                        </td>
                                        <td className="px-3 py-2 text-right tabular-nums text-muted whitespace-nowrap">
                                          {variant.grossWeightPerUnit.toFixed(3)} kg
                                        </td>
                                        <td className="px-3 py-2 text-center whitespace-nowrap">
                                          {(() => {
                                            const status = getStockStatusBadge(Number(variant.currentStock ?? variant.totalUnits ?? 0));
                                            return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${status.className}`}>{status.label}</span>;
                                          })()}
                                        </td>
                                        <td className="px-3 py-2 text-right whitespace-nowrap">
                                          <div className="flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => setHistoryTarget({ group, variant })}
                                              aria-label={`View history for variant ${group.name} - ${variant.finish} / ${variant.size}`}
                                              title={`View history for ${variant.finish} / ${variant.size}`}
                                              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                              <Clock3 size={15} className="text-muted" />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingGroup(group);
                                                setSelectedVariantId(variant.id);
                                                setModalOpen(true);
                                              }}
                                              aria-label={`Edit variant ${group.name} - ${variant.finish} / ${variant.size}`}
                                              title={`Edit ${group.name} - ${variant.finish} / ${variant.size}`}
                                              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border bg-white text-ink hover:bg-page transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                              <Pencil size={15} className="text-muted" />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() =>
                                                setDeleteTarget({
                                                  type: "variant",
                                                  group,
                                                  variantId: variant.id,
                                                  finish: variant.finish || "No finish",
                                                  size: variant.size || "No size",
                                                })
                                              }
                                              aria-label={`Delete variant ${variant.finish} / ${variant.size}`}
                                              title={`Delete variant ${variant.finish} / ${variant.size}`}
                                              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-red-200 bg-white text-red-600 hover:bg-red-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                                            >
                                              <Trash2 size={15} />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Group Cursor Pagination Bar */}
        {showGroupPagination && (
          <CursorPagination
            currentPage={currentPage}
            hasNextPage={Boolean(nextCursor)}
            hasPrevPage={currentPage > 1}
            totalGroupsCount={totalGroupsCount}
            totalVariantsCount={totalVariantsCount}
            itemsPerPage={pageSize}
            currentCount={groups.length}
            onPageChange={handleSelectPage}
            onNext={handleNextPage}
            onPrev={handlePrevPage}
            onPageSizeChange={handlePageSizeChange}
            pageSizeOptions={[10, 20, 50]}
            itemLabel="products"
            disabled={loading}
          />
        )}
      </div>

      {/* Add / Edit Product Group Modal */}
      <ProductGroupModal
        key={`${editingGroup?.id || "new"}-${selectedVariantId || "all"}`}
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setSelectedVariantId(null);
        }}
        initialGroup={editingGroup}
        selectedVariantId={selectedVariantId}
        onSuccess={(msg, updatedStock) => {
          setSuccessMessage(msg);
          invalidateClientCache("products:");
          invalidateClientCache("inventory:");
          invalidateClientCache("dashboard:");
          if (
            updatedStock &&
            Number.isFinite(updatedStock.combinedStock) &&
            Number.isFinite(updatedStock.totalUnits)
          ) {
            setGroups((prev) =>
              prev.map((group) =>
                group.id === updatedStock.groupId
                  ? {
                      ...group,
                      currentStock: updatedStock.combinedStock,
                      combinedStock: updatedStock.combinedStock,
                      totalUnits: updatedStock.totalUnits,
                    }
                  : group
              )
            );
          }
          pageCacheRef.current.clear();
          if (!editingGroup) {
            // Newly created product group: reset filters & go to page 1 so it appears at the very top
            setSearch("");
            setFinish("");
            setSize("");
            setCurrentPage(1);
            setCursorHistory([undefined]);
            setExpandedProductId(null);
            fetchPage(undefined, undefined, 1);
          } else {
            // Updated existing group: refresh current page
            fetchPage(cursorHistory[currentPage - 1], undefined, currentPage, true);
          }
          loadFilterOptions();
        }}
      />

      {/* Add Variant Modal */}
      <AddVariantModal
        isOpen={addVariantModalOpen}
        onClose={() => {
          setAddVariantModalOpen(false);
          setAddVariantTargetGroup(null);
        }}
        group={addVariantTargetGroup}
        onSuccess={handleVariantAdded}
      />

      {historyTarget && (
        <VariantHistoryModal
          isOpen={!!historyTarget}
          onClose={() => setHistoryTarget(null)}
          group={historyTarget.group}
          variant={historyTarget.variant}
        />
      )}

      {/* Explicit Delete Confirmation Dialog */}
      {deleteTarget && (
        <AdminModalBackdrop
          isOpen={!!deleteTarget}
          onClose={() => {
            if (!deleting) setDeleteTarget(null);
          }}
          align="center"
          disabled={deleting}
          aria-labelledby="delete-dialog-title"
        >
          <div className="relative w-full max-w-md rounded-card border border-border bg-surface p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                <Trash2 size={20} />
              </div>
              <div>
                <h3 id="delete-dialog-title" className="text-base font-bold text-ink">
                  {deleteTarget.type === "variant" ? "Delete Product Variant?" : "Delete Product?"}
                </h3>
                <p className="text-xs text-muted">This operation cannot be undone.</p>
              </div>
            </div>

            <div className="rounded-control bg-page p-3.5 text-xs text-ink space-y-1.5 border border-border">
              <p>
                <strong>Product:</strong> {deleteTarget.group.name}
              </p>
              {deleteTarget.type === "variant" ? (
                <>
                  <p>
                    <strong>Finish:</strong> {deleteTarget.finish}
                  </p>
                  <p>
                    <strong>Size:</strong> {deleteTarget.size}
                  </p>
                  <p className="text-[11px] text-muted pt-1 border-t border-border mt-2">
                    Sibling variants within &ldquo;{deleteTarget.group.name}&rdquo; will be preserved.
                  </p>
                </>
              ) : (
                <p className="text-[11px] text-red-700 pt-1 border-t border-border mt-2">
                  Warning: The product &ldquo;{deleteTarget.group.name}&rdquo; and all {deleteTarget.group.variantCount} variant(s) will be permanently deleted.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-control border border-border bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={deleting}
                onClick={confirmDeleteAction}
                className="inline-flex items-center gap-1.5 rounded-control bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {deleting && <Loader2 size={13} className="animate-spin" />}
                <span>{deleting ? "Deleting..." : "Confirm Delete"}</span>
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      )}
    </div>
  );
}
