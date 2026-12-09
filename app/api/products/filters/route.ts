import { NextRequest, NextResponse } from "next/server";
import { getCatalogFilterOptions } from "@/lib/catalog-filters-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/products/filters
 *
 * Returns distinct Finish and Size values extracted from Firestore product/variant data.
 * Powered by an efficient metadata projection document and in-memory cache.
 */
export async function GET(request: NextRequest) {
  try {
    const filters = await getCatalogFilterOptions();
    return NextResponse.json(filters, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to query catalog filter options:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to load catalog filter options.",
      },
      { status: 500 }
    );
  }
}
