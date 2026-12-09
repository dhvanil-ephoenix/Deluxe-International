import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { getCachedInventorySummary, getOrSetInventorySummary } from "@/lib/inventory-cache";

export const dynamic = "force-dynamic";

/**
 * GET /api/inventory/summary
 * Reads dashboard/catalog summary documents with in-memory caching (30s TTL).
 */
export async function GET(_request: NextRequest) {
  try {
    const cached = getCachedInventorySummary(30000);
    if (cached) {
      return NextResponse.json(cached);
    }

    const result = await getOrSetInventorySummary(async () => {
      const db = getAdminDb();
      const [summaryDoc, countsDoc] = await Promise.all([
        db.collection("metadata").doc("dashboard_summary").get(),
        db.collection("metadata").doc("product_counts").get(),
      ]);

      const summaryData = summaryDoc.data() || {};
      const countsData = countsDoc.data() || {};
      let totalGroups = typeof countsData.totalGroups === "number" ? countsData.totalGroups : undefined;

      // Fallback only if projection metadata is completely missing
      if (totalGroups === undefined) {
        const productCountSnap = await db.collection("products").count().get();
        totalGroups = productCountSnap.data().count;
      }

      return {
        totalGroups,
        totalVariants: Math.max(countsData.totalVariants ?? 0, totalGroups),
        availableStock: summaryData.availableStock ?? 0,
        outOfStockVariants: summaryData.outOfStockVariantCount ?? 0,
        netWeightTotal: summaryData.netWeightTotal ?? 0,
        grossWeightTotal: summaryData.grossWeightTotal ?? 0,
        inventoryStatus: [
          { label: "In Stock", value: summaryData.inStockVariantCount ?? 0 },
          { label: "Low Stock", value: summaryData.lowStockVariantCount ?? 0 },
          { label: "Out of Stock", value: summaryData.outOfStockVariantCount ?? 0 },
        ],
      };
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to load inventory summary:", error);
    return NextResponse.json(
      { error: "Failed to load inventory summary." },
      { status: 500 }
    );
  }
}
