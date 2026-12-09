"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  FilterX,
  History,
  ImagePlus,
  Layers,
  Package,
  Search,
} from "lucide-react";
import { CursorPagination } from "./CursorPagination";
import { SafeProductImage } from "./SafeProductImage";
import FilterDropdown, { getFilterDropdownWidthStyle } from "./FilterDropdown";
import { TableSkeleton } from "./Skeleton";
import { StockMovementModal } from "./StockMovementModal";
import { ProductGroup, ProductVariant } from "@/lib/validation";
import { readClientCache, refreshClientCache, readPageState, writePageState } from "@/lib/client-cache";
import { PageHeader } from "./PageHeader";
import { SuccessToast } from "./SuccessToast";

type GroupsApiResponse = {
  groups: ProductGroup[];
  nextCursorDocId: string | null;
  totalGroupsCount?: number;
  totalVariantsCount?: number;
  error?: string;
};

type InventorySummaryResponse = {
  totalGroups: number;
  totalVariants: number;
  availableStock: number;
  outOfStockVariants: number;
  netWeightTotal: number;
  grossWeightTotal: number;
};

function formatBuyingPrice(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? `₹${value.toFixed(2)}`
    : "—";
}

export function InventoryView() {
  const savedState = readPageState<{ search: string; finish: string; size: string; stockStatus: "all" | "in-stock" | "low" | "out"; currentPage: number; pageSize: number; cursorHistory: (string | undefined)[]; expandedGroupId: string | null }>("inventory:state");
  const initialPage = savedState?.currentPage ?? 1;
  const initialPageSize = savedState?.pageSize ?? 10;
  const initialCursor = savedState?.cursorHistory?.[initialPage - 1] || undefined;
  const initialProductCacheKey = `products:page:${JSON.stringify({ targetPageNum: initialPage, cursor: initialCursor || "root", limit: initialPageSize, search: savedState?.search?.trim() ?? "", finish: savedState?.finish?.trim() ?? "", size: savedState?.size?.trim() ?? "", stockStatus: savedState?.stockStatus ?? "all" })}`;
  const initialProductCache = readClientCache<GroupsApiResponse>(initialProductCacheKey);
  const [groups, setGroups] = useState<ProductGroup[]>(initialProductCache?.value.groups || []);
  const [loading, setLoading] = useState<boolean>(!initialProductCache);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Summary KPIs state (single read endpoint)
  const [summary, setSummary] = useState<InventorySummaryResponse | null>(() => readClientCache<InventorySummaryResponse>("inventory:summary")?.value ?? null);

  // Single expanded group tracking: only ONE product's variants can be open at a time
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(savedState?.expandedGroupId ?? null);

  // Search and Filter controls
  const [search, setSearch] = useState<string>(savedState?.search ?? "");
  const [finish, setFinish] = useState<string>(savedState?.finish ?? "");
  const [size, setSize] = useState<string>(savedState?.size ?? "");
  const [stockStatus, setStockStatus] = useState<"all" | "in-stock" | "low" | "out">(
    savedState?.stockStatus || "all"
  );
  const hasActiveFilters = Boolean(search.trim() || finish || size || stockStatus !== "all");

  useEffect(() => {
    const requestedStatus = new URLSearchParams(window.location.search).get("stockStatus");
    if (requestedStatus === "in-stock" || requestedStatus === "low" || requestedStatus === "out") {
      setStockStatus(requestedStatus);
    }
  }, []);

  // Dynamic filter options fetched from Firestore via /api/products/filters
  const [availableFinishes, setAvailableFinishes] = useState<string[]>([]);
  const [availableSizes, setAvailableSizes] = useState<string[]>([]);

  const loadFilterOptions = useCallback(async () => {
    try {
      const cached = readClientCache<{ finishes?: string[]; sizes?: string[] }>("catalog:filters");
      if (cached && !cached.stale) {
        if (Array.isArray(cached.value.finishes)) setAvailableFinishes(cached.value.finishes);
        if (Array.isArray(cached.value.sizes)) setAvailableSizes(cached.value.sizes);
        return;
      }
      const data = await refreshClientCache("catalog:filters", async () => {
        const res = await fetch("/api/products/filters");
        if (!res.ok) throw new Error("Failed to load filter options");
        return res.json();
      }, 60_000, 300_000);
      if (Array.isArray(data.finishes)) setAvailableFinishes(data.finishes);
      if (Array.isArray(data.sizes)) setAvailableSizes(data.sizes);
    } catch (err) {
      console.error("Failed to load filter options in InventoryView:", err);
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

  // Stock Movement modal target
  const [movementModalTarget, setMovementModalTarget] = useState<{
    group: ProductGroup;
    variant: ProductVariant;
    type: "in" | "out";
  } | null>(null);

  // Pagination state (10, 20, 50 product groups per page)
  const [currentPage, setCurrentPage] = useState<number>(savedState?.currentPage ?? 1);
  const [pageSize, setPageSize] = useState<number>(savedState?.pageSize ?? 10);
  const [nextCursor, setNextCursor] = useState<string | null>(initialProductCache?.value.nextCursorDocId ?? null);
  const [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>(savedState?.cursorHistory ?? [undefined]);
  const [totalGroupsCount, setTotalGroupsCount] = useState<number | undefined>(initialProductCache?.value.totalGroupsCount);
  const [totalVariantsCount, setTotalVariantsCount] = useState<number | undefined>(initialProductCache?.value.totalVariantsCount);
  // Client memory cache for visited inventory pages
  const pageCacheRef = useRef<Map<number, { groups: ProductGroup[]; nextCursor: string | null }>>(new Map());
  // In-flight request deduplication map to prevent concurrent duplicate queries
  const inFlightRequestsRef = useRef<Map<string, Promise<GroupsApiResponse>>>(new Map());
  const requestVersionRef = useRef(0);

  useEffect(() => {
    writePageState("inventory:state", { search, finish, size, stockStatus, currentPage, pageSize, cursorHistory, expandedGroupId });
  }, [search, finish, size, stockStatus, currentPage, pageSize, cursorHistory, expandedGroupId]);

  // Fetch single-document KPI summary
  const fetchSummary = useCallback(async () => {
    try {
      const cached = readClientCache<InventorySummaryResponse>("inventory:summary");
      if (cached) {
        setSummary(cached.value);
        if (!cached.stale) return;
      }
      const data = await refreshClientCache("inventory:summary", async () => {
        const res = await fetch("/api/inventory/summary");
        if (!res.ok) throw new Error("Failed to load inventory summary");
        return res.json() as Promise<InventorySummaryResponse>;
      }, 30_000, 90_000);
      setSummary(data);
    } catch (e) {
      console.error("Failed to load inventory summary:", e);
    }
  }, []);

  // Fetch paginated groups
  const fetchPage = useCallback(
    async (cursor?: string, overrideLimit?: number, targetPageNum = 1) => {
      const requestVersion = ++requestVersionRef.current;
      const limitToUse = overrideLimit ?? pageSize;
      // Products and Inventory consume the same /api/products response. Keep
      // page state local, but share the underlying product-data cache entry.
      const cacheKey = `products:page:${JSON.stringify({ targetPageNum, cursor: cursor || "root", limit: limitToUse, search: search.trim(), finish: finish.trim(), size: size.trim(), stockStatus })}`;
      const sharedCached = readClientCache<GroupsApiResponse>(cacheKey);
      if (sharedCached) {
        setGroups(sharedCached.value.groups || []);
        setNextCursor(sharedCached.value.nextCursorDocId);
        if (typeof sharedCached.value.totalGroupsCount === "number") setTotalGroupsCount(sharedCached.value.totalGroupsCount);
        if (typeof sharedCached.value.totalVariantsCount === "number") setTotalVariantsCount(sharedCached.value.totalVariantsCount);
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

      if (!sharedCached) setLoading(true);
      setError(null);

      const requestKey = `${targetPageNum}_${cursor || "root"}_${limitToUse}_${search.trim()}_${finish.trim()}_${size.trim()}_${stockStatus}`;

      try {
        let requestPromise = inFlightRequestsRef.current.get(requestKey);

        if (!requestPromise) {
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

          requestPromise = refreshClientCache(cacheKey, () => fetch(`/api/products?${params.toString()}`).then(async (res) => {
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error || `HTTP ${res.status}: Failed to fetch inventory.`);
            }
            return res.json();
          }), 30_000, 120_000);

          inFlightRequestsRef.current.set(requestKey, requestPromise);
        }

        const data: GroupsApiResponse = await requestPromise;
        if (requestVersion !== requestVersionRef.current) return;
        const loadedGroups = data.groups || [];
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
        setError(err instanceof Error ? err.message : "Unable to load inventory data.");
        setGroups([]);
      } finally {
        inFlightRequestsRef.current.delete(requestKey);
        if (requestVersion === requestVersionRef.current) setLoading(false);
      }
    },
    [search, finish, size, stockStatus, pageSize]
  );

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  const handleApplyFilter = () => {
    inFlightRequestsRef.current.clear();
    pageCacheRef.current.clear();
    setTotalGroupsCount(undefined);
    setTotalVariantsCount(undefined);
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedGroupId(null);
    fetchPage(undefined, undefined, 1);
  };

  const handleClearFilters = () => {
    inFlightRequestsRef.current.clear();
    pageCacheRef.current.clear();
    setSearch("");
    setFinish("");
    setSize("");
    setStockStatus("all");
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedGroupId(null);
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
      setExpandedGroupId(null);
      return;
    }

    // If starting cursor for targetPage is already cached in cursorHistory:
    const targetCursor = cursorHistory[targetPage - 1];
    if (targetPage === 1 || targetCursor !== undefined) {
      setCurrentPage(targetPage);
      setExpandedGroupId(null);
      fetchPage(targetCursor, undefined, targetPage);
      return;
    }

    // Resolve intervening pages sequentially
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

        const cacheKey = `products:page:${JSON.stringify({ targetPageNum: resolvingPage, cursor: activeCursor || "root", limit: pageSize, search: search.trim(), finish: finish.trim(), size: size.trim(), stockStatus })}`;
        const data = await refreshClientCache(cacheKey, async () => {
          const res = await fetch(`/api/products?${params.toString()}`);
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

        // Cache page data in memory
        pageCacheRef.current.set(currentKnownPage, {
          groups: lastFetchedGroups,
          nextCursor: lastNextCursor,
        });

        if (!data.nextCursorDocId && currentKnownPage < targetPage) {
          break;
        }
      }

      setCursorHistory(updatedHistory);
      const actualTargetPage = Math.min(targetPage, currentKnownPage);
      setCurrentPage(actualTargetPage);
      setGroups(lastFetchedGroups);
      setNextCursor(lastNextCursor);
      setExpandedGroupId(null);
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
    setExpandedGroupId(null);
    fetchPage(nextCursor, undefined, nextPage);
  };

  const handlePrevPage = () => {
    if (currentPage <= 1) return;
    const prevPage = currentPage - 1;
    const prevCursor = cursorHistory[prevPage - 1];
    setCurrentPage(prevPage);
    setExpandedGroupId(null);
    fetchPage(prevCursor, undefined, prevPage);
  };

  const handlePageSizeChange = (newPageSize: number) => {
    if (newPageSize === pageSize) return;
    inFlightRequestsRef.current.clear();
    pageCacheRef.current.clear();
    setPageSize(newPageSize);
    setCurrentPage(1);
    setCursorHistory([undefined]);
    setExpandedGroupId(null);
    fetchPage(undefined, newPageSize, 1);
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroupId((prev) => (prev === groupId ? null : groupId));
  };

  // Filter in-memory groups by stockStatus if applied
  const displayedGroups = groups
    .map((group) => {
      const matchingVariants = group.variants.filter((v) => {
        const stock = Number(v.currentStock ?? v.totalUnits ?? 0);
        const matchesStatus = stockStatus === "out"
          ? stock === 0
          : stockStatus === "low"
            ? stock > 0 && stock < 10
            : stockStatus === "in-stock"
              ? stock >= 10
              : true;
        return matchesStatus && (!finish || v.finish.trim().toLowerCase() === finish.trim().toLowerCase()) &&
          (!size || v.size.trim().toLowerCase() === size.trim().toLowerCase());
      });
      const matchingStock = matchingVariants.reduce(
        (sum, variant) => sum + Number(variant.currentStock ?? variant.totalUnits ?? 0),
        0
      );
      return {
        ...group,
        variants: matchingVariants,
        variantCount: matchingVariants.length,
        currentStock: matchingStock,
        combinedStock: matchingStock,
      };
    })
    .filter((g) => g.variants.length > 0);
  const resolvedTotalGroupsCount = totalGroupsCount !== undefined ? totalGroupsCount : summary?.totalGroups;
  const showGroupPagination = !loading && !error && displayedGroups.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="STOCK CONTROL" title="Inventory" subtitle="Track stock levels, availability and inventory details." icon={Boxes} />

      <SuccessToast message={successMessage} onClose={() => setSuccessMessage(null)} />

      {/* Filter and Search Bar */}
      <div className="rounded-card border border-border bg-surface p-4 shadow-card">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center lg:gap-3">
          {/* Search input */}
          <div className="relative lg:flex-1 lg:min-w-[280px] lg:max-w-[320px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product..."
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

          {/* Stock Status Filter */}
          <div
            className="w-full transition-[width] duration-150 lg:w-[100px] lg:[width:var(--filter-dropdown-width,100px)] [&>div>button]:!h-9"
            style={getFilterDropdownWidthStyle(100, "Stock", stockStatus !== "all"
              ? (stockStatus === "in-stock" ? "In Stock (10+)" : stockStatus === "low" ? "Low Stock (1–9)" : "Out of Stock (0)")
              : "")}
          >
            <FilterDropdown
              value={stockStatus}
              onChange={(value) => setStockStatus((value || "all") as typeof stockStatus)}
              options={[
                { value: "in-stock", label: "In Stock (10+)" },
                { value: "low", label: "Low Stock (1–9)" },
                { value: "out", label: "Out of Stock (0)" },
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

      {/* Grouped Inventory Table */}
      <div className="overflow-hidden rounded-card border border-border bg-surface shadow-card">
        {loading ? (
          <TableSkeleton rows={8} columns={5} />
        ) : error ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
              <AlertCircle size={24} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">Failed to Load Inventory</h3>
            <p className="mt-1 max-w-sm text-xs text-muted">{error}</p>
            <button
              type="button"
              onClick={() => fetchPage(cursorHistory[currentPage - 1])}
              className="mt-4 rounded-control border border-border bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-page shadow-sm"
            >
              Try Again
            </button>
          </div>
        ) : displayedGroups.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-muted">
              <Package size={24} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">No Inventory Records Found</h3>
            <p className="mt-1 max-w-sm text-xs text-muted">
              {search || finish || size || stockStatus !== "all"
                ? "No products or variants matched your stock filters."
                : "No inventory catalog items exist yet."}
            </p>
          </div>
        ) : (
          <div>
            {/* Mobile & Tablet Layout: Inventory Cards + Expandable Variants (Screens < 1024px) */}
            <div className="lg:hidden divide-y divide-border">
              {displayedGroups.map((group) => {
                const isExpanded = expandedGroupId === group.id;
                return (
                  <div
                    key={`mobile-inventory-card-${group.id}`}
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
                              <Boxes size={12} />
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

                    {/* Product Actions Bar */}
                    <div className="flex items-center justify-between gap-1.5 sm:gap-2 pt-2 border-t border-slate-100 flex-wrap">
                      {/* View / Hide Variants Toggle */}
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-label={isExpanded ? `Hide variants for ${group.name}` : `View variants for ${group.name}`}
                        title={isExpanded ? "Hide Variants" : "View Variants"}
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-control text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isExpanded
                            ? "bg-blue-50 text-primary border border-primary/30 hover:bg-blue-100"
                            : "border border-primary text-primary hover:bg-blue-50"
                        }`}
                      >
                        {isExpanded ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>

                      <div className="text-[11px] text-muted">
                        <span className="font-medium text-slate-700">{group.variants.length}</span> variant{group.variants.length === 1 ? "" : "s"} listed
                      </div>
                    </div>

                    {/* Expandable Variants Section */}
                    {isExpanded && (
                      <div className="rounded-control border border-border bg-slate-50/80 overflow-hidden mt-2 animate-in fade-in duration-150">
                        {/* Header to identify product while viewing variants */}
                        <div className="flex items-center justify-between border-b border-border bg-slate-100/95 backdrop-blur-sm px-3 py-2 text-xs">
                          <span className="font-bold text-[#142B4A] truncate">
                            {group.name} — Variants ({group.variants.length})
                          </span>
                          <span className="text-[10px] text-muted shrink-0 font-medium hidden sm:inline">
                            Scroll for more
                          </span>
                        </div>

                        {/* Variant Cards List: naturally expands on mobile so page scrolls normally, capped on sm+ */}
                        <div className="p-2.5 sm:p-3 space-y-2.5 sm:max-h-[460px] sm:overflow-y-auto sm:overscroll-contain">
                          {group.variants.map((variant) => {
                            const stock = Number(variant.currentStock ?? variant.totalUnits ?? 0);
                            const netWeightUnit = Number(variant.netWeightPerUnit ?? 0);
                            const grossWeightUnit = Number(variant.grossWeightPerUnit ?? 0);

                            const isOutOfStock = stock === 0;
                            const isLowStock = stock > 0 && stock < 10;

                            return (
                              <div
                                key={`inventory-variant-card-${variant.id}`}
                                className="rounded-control border border-border bg-white p-3 space-y-2.5 shadow-2xs transition"
                              >
                                {/* Variant Card Top: Finish, Size, Stock Status */}
                                <div className="flex items-start justify-between gap-2.5">
                                <div className="flex min-w-0 items-center gap-2.5">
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
                                    {variant.sku && (
                                      <div className="text-[10px] text-muted font-mono mt-0.5">
                                        SKU: {variant.sku}
                                      </div>
                                    )}
                                  </div>

                                </div>

                                  {/* Stock Status Badge */}
                                  <div className="shrink-0">
                                    {isOutOfStock ? (
                                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 border border-red-200">
                                        Out of Stock
                                      </span>
                                    ) : isLowStock ? (
                                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                                        Low Stock
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                                        In Stock
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Variant Specs: Available Stock and Weights */}
                                <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50/70 p-2 rounded-control border border-slate-100">
                                  <div>
                                    <span className="text-muted block text-[10px]">Available Stock</span>
                                    <span className="font-extrabold text-[#142B4A] tabular-nums">
                                      {stock.toLocaleString()} pcs
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-muted block text-[10px]">Buying Price (₹) / Per Unit</span>
                                    <span className="font-medium text-ink tabular-nums">
                                      {formatBuyingPrice(variant.buyingPrice)}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-muted block text-[10px]">Net Wt / Unit</span>
                                    <span className="font-medium text-ink tabular-nums">
                                      {netWeightUnit.toFixed(3)} kg
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-muted block text-[10px]">Gross Wt / Unit</span>
                                    <span className="font-medium text-ink tabular-nums">
                                      {grossWeightUnit.toFixed(3)} kg
                                    </span>
                                  </div>
                                </div>

                                {/* Stock In / Stock Out Actions */}
                                <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setMovementModalTarget({
                                        group,
                                        variant,
                                        type: "in",
                                      })
                                    }
                                    aria-label={`Stock In for ${variant.finish || "variant"} ${variant.size || ""}`}
                                    title="Stock In"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 transition-colors shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                  >
                                    <ArrowDownLeft size={16} />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setMovementModalTarget({
                                        group,
                                        variant,
                                        type: "out",
                                      })
                                    }
                                    aria-label={`Stock Out for ${variant.finish || "variant"} ${variant.size || ""}`}
                                    title="Stock Out"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-amber-200 bg-white text-amber-700 hover:bg-amber-50 transition-colors shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                  >
                                    <ArrowUpRight size={16} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Layout: Table + Expanded Variants Row (Screens >= 1024px) */}
            <div className="hidden lg:block overflow-x-auto max-w-full">
              <table className="w-full min-w-[800px] text-left text-xs">
              <thead className="bg-surface-muted border-b border-border font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="w-12 px-3 py-3.5 text-center"></th>
                  <th className="px-4 py-3.5">Product Family</th>
                  <th className="px-4 py-3.5">Variants</th>
                  <th className="px-4 py-3.5 text-right">Available Stock</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {displayedGroups.map((group) => {
                  const isExpanded = expandedGroupId === group.id;
                  return (
                    <Fragment key={group.id}>
                      {/* Product Group Row */}
                      <tr
                        className={`transition-colors cursor-pointer hover:bg-page/70 ${isExpanded ? "bg-slate-50/70" : ""
                          }`}
                        onClick={() => toggleGroup(group.id)}
                      >
                        <td className="px-3 py-3.5 text-center">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? "Collapse variants" : "Expand variants"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGroup(group.id);
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded-control text-muted hover:text-ink hover:bg-surface-muted"
                          >
                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                              <SafeProductImage
                                src={group.image?.secure_url}
                                alt={group.name}
                                width={44}
                                height={44}
                              />
                            </div>
                            <span className="font-semibold text-sm text-ink">{group.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted">
                          <span className="inline-flex items-center gap-1.5 rounded-control bg-slate-100 px-2 py-1 text-[11px] font-medium text-ink">
                            <Layers size={13} className="text-muted" />
                            {group.variantCount} {group.variantCount === 1 ? "variant" : "variants"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-ink tabular-nums">
                          {group.currentStock.toLocaleString()} units
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => toggleGroup(group.id)}
                            aria-label={isExpanded ? `Hide variants for ${group.name}` : `View variants for ${group.name}`}
                            title={isExpanded ? "Hide Variants" : "View Variants"}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-primary text-primary hover:bg-blue-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {isExpanded ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </td>
                      </tr>

                      {/* Nested Variants Table when expanded */}
                      {isExpanded && (
                        <tr>
                          <td colSpan={5} className="bg-slate-50/70 p-3 sm:p-5 border-t border-b border-border">
                            <div className="overflow-x-auto rounded-card border border-border bg-surface shadow-sm">
                              <table className="w-full min-w-[800px] text-left text-xs">
                                <thead className="bg-surface-muted border-b border-border font-semibold uppercase tracking-wider text-muted">
                                  <tr>
                                    <th className="py-2.5 pl-11 pr-3.5">Image</th>
                                    <th className="px-3.5 py-2.5">Finish</th>
                                    <th className="px-3.5 py-2.5">Size</th>
                                    <th className="px-3.5 py-2.5 text-right">Available Stock</th>
                                    <th className="px-3.5 py-2.5 text-right">Buying Price (₹) / Per Unit</th>
                                    <th className="px-3.5 py-2.5 text-right">Net Wt / Unit</th>
                                    <th className="px-3.5 py-2.5 text-right">Gross Wt / Unit</th>
                                    <th className="px-3.5 py-2.5 text-center">Status</th>
                                    <th className="px-3.5 py-2.5 text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                  {group.variants.map((variant) => {
                                    const stock = Number(variant.currentStock ?? variant.totalUnits ?? 0);
                                    const netWeightUnit = Number(variant.netWeightPerUnit ?? 0);
                                    const grossWeightUnit = Number(variant.grossWeightPerUnit ?? 0);

                                    const isOutOfStock = stock === 0;
                                    const isLowStock = stock > 0 && stock < 10;

                                    return (
                                      <tr key={variant.id} className="hover:bg-page/50 transition-colors">
                                        <td className="py-2.5 pl-11 pr-3.5">
                                          <div className="h-9 w-9 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                                            <SafeProductImage
                                              src={variant.image?.secure_url}
                                              alt={`${group.name} ${variant.finish || ""} ${variant.size || ""}`}
                                              width={36}
                                              height={36}
                                              placeholderIconSize={14}
                                            />
                                          </div>
                                        </td>
                                        <td className="px-3.5 py-2.5 font-medium text-ink">
                                          {variant.finish || "—"}
                                        </td>
                                        <td className="px-3.5 py-2.5 font-medium text-ink">
                                          {variant.size || "—"}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right tabular-nums font-bold text-ink">
                                          {stock.toLocaleString()}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right tabular-nums text-muted">
                                          {formatBuyingPrice(variant.buyingPrice)}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right tabular-nums text-muted">
                                          {netWeightUnit.toFixed(3)} kg
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right tabular-nums text-muted">
                                          {grossWeightUnit.toFixed(3)} kg
                                        </td>
                                        <td className="px-3.5 py-2.5 text-center">
                                          {isOutOfStock ? (
                                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 border border-red-200">
                                              Out of Stock
                                            </span>
                                          ) : isLowStock ? (
                                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                                              Low Stock
                                            </span>
                                          ) : (
                                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                                              In Stock
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right">
                                          <div className="flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setMovementModalTarget({
                                                  group,
                                                  variant,
                                                  type: "in",
                                                })
                                              }
                                              aria-label={`Stock In for ${variant.finish || "variant"} ${variant.size || ""}`}
                                              title="Stock In"
                                              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                              <ArrowDownLeft size={15} />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() =>
                                                setMovementModalTarget({
                                                  group,
                                                  variant,
                                                  type: "out",
                                                })
                                              }
                                              aria-label={`Stock Out for ${variant.finish || "variant"} ${variant.size || ""}`}
                                              title="Stock Out"
                                              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-amber-200 bg-white text-amber-700 hover:bg-amber-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                              <ArrowUpRight size={15} />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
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
            totalGroupsCount={resolvedTotalGroupsCount}
            totalVariantsCount={totalVariantsCount !== undefined ? totalVariantsCount : summary?.totalVariants}
            itemsPerPage={pageSize}
            currentCount={displayedGroups.length}
            onPageChange={handleSelectPage}
            onNext={handleNextPage}
            onPrev={handlePrevPage}
            onPageSizeChange={handlePageSizeChange}
            pageSizeOptions={[10, 20, 50]}
            itemLabel="inventory groups"
            disabled={loading}
          />
        )}
      </div>

      {/* Stock In / Out Modal */}
      {movementModalTarget && (
        <StockMovementModal
          isOpen={Boolean(movementModalTarget)}
          group={movementModalTarget.group}
          variant={movementModalTarget.variant}
          defaultType={movementModalTarget.type}
          onClose={() => setMovementModalTarget(null)}
          onSuccess={(msg, updateData) => {
            setSuccessMessage(msg);
            if (updateData) {
              const targetGroupId = updateData.groupId;
              const targetVariantId = updateData.variantId;
              const targetFinish = updateData.variantFinish || movementModalTarget?.variant?.finish;
              const targetSize = updateData.variantSize || movementModalTarget?.variant?.size;

              const applyTargetedUpdate = (groupList: ProductGroup[]) =>
                groupList.map((g) => {
                  // Robust group match: check group ID, or check if any variant matches ID or finish+size
                  const containsVariant = g.variants.some(
                    (v) =>
                      v.id === targetVariantId ||
                      (Boolean(targetFinish && targetSize) && v.finish === targetFinish && v.size === targetSize)
                  );

                  if (g.id !== targetGroupId && !containsVariant) {
                    return g;
                  }

                  const updatedVariants = g.variants.map((v) => {
                    const isTargetVariant =
                      v.id === targetVariantId ||
                      (Boolean(targetFinish && targetSize) && v.finish === targetFinish && v.size === targetSize);

                    if (!isTargetVariant) return v;
                    return {
                      ...v,
                      currentStock: updateData.resultingStock,
                    };
                  });

                  const updatedCombinedStock =
                    typeof updateData.newCombinedStock === "number"
                      ? updateData.newCombinedStock
                      : updatedVariants.reduce(
                        (sum, v) => sum + (v.currentStock !== undefined ? Number(v.currentStock) : Number(v.totalUnits || 0)),
                        0
                      );

                  return {
                    ...g,
                    variants: updatedVariants,
                    currentStock: updatedCombinedStock,
                    combinedStock: updatedCombinedStock,
                  };
                });

              // 1. Update active groups state immediately (visible in UI immediately without reload!)
              setGroups(applyTargetedUpdate);

              // 2. Update all cached pages in memory so back/forward navigation keeps the fresh stock
              pageCacheRef.current.forEach((cachedPage, pageNum) => {
                pageCacheRef.current.set(pageNum, {
                  ...cachedPage,
                  groups: applyTargetedUpdate(cachedPage.groups),
                });
              });

              // 3. Update Available Stock KPI card immediately without refetching from Firestore
              if (updateData.movementApplied !== false) {
                setSummary((prev) =>
                  prev ? { ...prev, availableStock: prev.availableStock + updateData.delta } : prev
                );
              }
            } else {
              fetchPage(cursorHistory[currentPage - 1]);
              fetchSummary();
            }
          }}
        />
      )}
    </div>
  );
}
