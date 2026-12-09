import "server-only";

import type { Firestore } from "firebase-admin/firestore";
import { inventoryStatusCounts } from "@/lib/inventory-summary";
import type { DashboardProduct } from "@/types/dashboard";

const SUMMARY_VERSION = 2;
const LOW_STOCK_THRESHOLD = 10;

function numberValue(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function variantsFor(data: Record<string, any>) {
  return Array.isArray(data.variants) && data.variants.length > 0 ? data.variants : [data];
}

function stockFor(variant: Record<string, any>) {
  return Math.max(0, numberValue(variant.currentStock ?? variant.totalUnits));
}

export function isDashboardSummaryReconciled(data: Record<string, any>) {
  if (data.inventorySummaryVersion !== SUMMARY_VERSION || !Array.isArray(data.lowStockProducts)) return false;
  const updatedAt = toMillis(data.updatedAt);
  const reconciledAt = toMillis(data.inventorySummaryReconciledAt);
  return reconciledAt >= updatedAt;
}

function toMillis(value: unknown) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object" && value !== null && "toMillis" in value && typeof value.toMillis === "function") {
    return value.toMillis();
  }
  if (typeof value === "string" || typeof value === "number") {
    const millis = new Date(value).getTime();
    return Number.isFinite(millis) ? millis : 0;
  }
  return 0;
}

export async function reconcileDashboardSummary(db: Firestore) {
  const productsSnapshot = await db.collection("products").get();
  let totalStockQuantity = 0;
  let totalVariants = 0;
  let netWeightTotal = 0;
  let grossWeightTotal = 0;
  const allVariants: Record<string, any>[] = [];
  const lowStockProducts: DashboardProduct[] = [];

  for (const doc of productsSnapshot.docs) {
    const data = doc.data() as Record<string, any>;
    const variants = variantsFor(data);
    totalVariants += variants.length;

    for (const [index, variant] of variants.entries()) {
      const stock = stockFor(variant);
      const totalUnits = numberValue(variant.totalUnits);
      totalStockQuantity += stock;
      netWeightTotal += numberValue(variant.netWeightPerUnit) * totalUnits;
      grossWeightTotal += numberValue(variant.grossWeightPerUnit) * totalUnits;
      allVariants.push({ ...variant, currentStock: stock });

      if (stock > 0 && stock < LOW_STOCK_THRESHOLD) {
        lowStockProducts.push({
          id: `${doc.id}:${String(variant.id ?? index)}`,
          name: String(data.name ?? variant.name ?? "Product"),
          sku: String(variant.sku ?? data.sku ?? "—"),
          category: String(data.category ?? "Uncategorized"),
          imageUrl: typeof variant.image?.secure_url === "string"
            ? variant.image.secure_url
            : typeof data.image?.secure_url === "string"
              ? data.image.secure_url
              : undefined,
          stock,
          threshold: LOW_STOCK_THRESHOLD,
        });
      }
    }
  }

  const statusCounts = inventoryStatusCounts(allVariants);
  lowStockProducts.sort((left, right) => left.stock - right.stock);

  const summaryRef = db.collection("metadata").doc("dashboard_summary");
  const countsRef = db.collection("metadata").doc("product_counts");
  const now = new Date();

  await db.runTransaction(async (transaction) => {
    const summarySnapshot = await transaction.get(summaryRef);
    const existing = summarySnapshot.data() ?? {};
    if (isDashboardSummaryReconciled(existing)) return;

    transaction.set(summaryRef, {
      totalProducts: productsSnapshot.size,
      totalGroups: productsSnapshot.size,
      totalVariants,
      totalVariantCount: totalVariants,
      totalStockQuantity,
      availableStock: totalStockQuantity,
      netWeightTotal,
      grossWeightTotal,
      ...statusCounts,
      lowStockProducts,
      inventorySummaryVersion: SUMMARY_VERSION,
      inventorySummaryReconciledAt: now,
      updatedAt: now,
    }, { merge: true });

    transaction.set(countsRef, {
      totalGroups: productsSnapshot.size,
      totalVariants,
      updatedAt: now,
    }, { merge: true });
  });

  return {
    totalProducts: productsSnapshot.size,
    totalVariants,
    lowStockProducts,
  };
}

