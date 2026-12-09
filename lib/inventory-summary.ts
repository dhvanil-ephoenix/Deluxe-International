export type InventoryVariantLike = {
  currentStock?: unknown;
  totalUnits?: unknown;
};

export type InventoryStatusDelta = {
  inStockVariantCount: number;
  lowStockVariantCount: number;
  outOfStockVariantCount: number;
};

function availableStock(variant: InventoryVariantLike) {
  const value = Number(variant.currentStock ?? variant.totalUnits ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function inventoryStatusCounts(variants: InventoryVariantLike[]): InventoryStatusDelta {
  return variants.reduce<InventoryStatusDelta>((counts, variant) => {
    const stock = availableStock(variant);
    if (stock === 0) counts.outOfStockVariantCount += 1;
    else if (stock < 10) counts.lowStockVariantCount += 1;
    else counts.inStockVariantCount += 1;
    return counts;
  }, { inStockVariantCount: 0, lowStockVariantCount: 0, outOfStockVariantCount: 0 });
}

export function inventoryStockStatusValues(variants: InventoryVariantLike[]): string[] {
  const values = new Set<string>();
  for (const variant of variants) {
    const stock = availableStock(variant);
    values.add(stock === 0 ? "out" : stock < 10 ? "low" : "in-stock");
  }
  return Array.from(values);
}

export function inventoryStatusDelta(
  previous: InventoryVariantLike[],
  next: InventoryVariantLike[]
): InventoryStatusDelta {
  const before = inventoryStatusCounts(previous);
  const after = inventoryStatusCounts(next);
  return {
    inStockVariantCount: after.inStockVariantCount - before.inStockVariantCount,
    lowStockVariantCount: after.lowStockVariantCount - before.lowStockVariantCount,
    outOfStockVariantCount: after.outOfStockVariantCount - before.outOfStockVariantCount,
  };
}

