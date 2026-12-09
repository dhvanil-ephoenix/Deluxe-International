export type FilterFacet = {
  name: string;
  count: number;
};

export type CatalogFiltersData = {
  finishes: string[];
  sizes: string[];
  finishCounts: Record<string, FilterFacet>;
  sizeCounts: Record<string, FilterFacet>;
  updatedAt: string;
  version: number;
};

export function cleanFacetValue(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  // Exclude null-like or placeholder strings
  if (/^(null|undefined|none|n\/a|no finish|no size)$/i.test(trimmed)) return null;
  return trimmed;
}

export function sortFinishes(finishes: string[]): string[] {
  return [...finishes].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function sortSizes(sizes: string[]): string[] {
  return [...sizes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

/**
 * Pure helper function to compute updated filter facets given existing data, additions, and removals.
 * Handles deduplication, empty values, casing, and zero-count cleanup.
 */
export function computeUpdatedFilterFacets(
  existingData: CatalogFiltersData | undefined,
  {
    additions = [],
    removals = [],
  }: {
    additions?: Array<{ finish?: string; size?: string }>;
    removals?: Array<{ finish?: string; size?: string }>;
  }
): CatalogFiltersData {
  const finishCounts: Record<string, FilterFacet> = {};
  const sizeCounts: Record<string, FilterFacet> = {};

  if (existingData?.finishCounts) {
    for (const [k, v] of Object.entries(existingData.finishCounts)) {
      if (v && v.count > 0) finishCounts[k] = { ...v };
    }
  }
  if (existingData?.sizeCounts) {
    for (const [k, v] of Object.entries(existingData.sizeCounts)) {
      if (v && v.count > 0) sizeCounts[k] = { ...v };
    }
  }

  // 1. Process Removals
  for (const rem of removals) {
    const cleanF = cleanFacetValue(rem.finish);
    const cleanS = cleanFacetValue(rem.size);

    if (cleanF) {
      const key = cleanF.toLowerCase();
      if (finishCounts[key]) {
        finishCounts[key].count--;
        if (finishCounts[key].count <= 0) {
          delete finishCounts[key];
        }
      }
    }

    if (cleanS) {
      const key = cleanS.toLowerCase();
      if (sizeCounts[key]) {
        sizeCounts[key].count--;
        if (sizeCounts[key].count <= 0) {
          delete sizeCounts[key];
        }
      }
    }
  }

  // 2. Process Additions
  for (const add of additions) {
    const cleanF = cleanFacetValue(add.finish);
    const cleanS = cleanFacetValue(add.size);

    if (cleanF) {
      const key = cleanF.toLowerCase();
      if (!finishCounts[key]) {
        finishCounts[key] = { name: cleanF, count: 0 };
      }
      finishCounts[key].count++;
    }

    if (cleanS) {
      const key = cleanS.toLowerCase();
      if (!sizeCounts[key]) {
        sizeCounts[key] = { name: cleanS, count: 0 };
      }
      sizeCounts[key].count++;
    }
  }

  const finishes = sortFinishes(
    Object.values(finishCounts)
      .filter((f) => f.count > 0)
      .map((f) => f.name)
  );

  const sizes = sortSizes(
    Object.values(sizeCounts)
      .filter((s) => s.count > 0)
      .map((s) => s.name)
  );

  return {
    finishes,
    sizes,
    finishCounts,
    sizeCounts,
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}
