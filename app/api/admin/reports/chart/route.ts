import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { getCachedMovementChart, setCachedMovementChart } from "@/lib/dashboard-cache";

export const dynamic = "force-dynamic";

function toJsDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (value && typeof value === "object" && "toDate" in value) {
    const toDate = (value as { toDate?: unknown }).toDate;
    if (typeof toDate === "function") {
      try {
        const converted = toDate.call(value);
        return converted instanceof Date && !Number.isNaN(converted.getTime())
          ? converted
          : null;
      } catch {
        return null;
      }
    }
  }

  if (typeof value === "string" || typeof value === "number") {
    const converted = new Date(value);
    return Number.isNaN(converted.getTime()) ? null : converted;
  }

  return null;
}

/**
 * GET /api/admin/reports/chart
 *
 * On-demand Stock In / Stock Out report chart route:
 * 1. Requires valid admin authorization (session cookie or bearer token).
 * 2. Supports optional date bounds: `startDate` (YYYY-MM-DD) and `endDate` (YYYY-MM-DD).
 * 3. Reads at most 500 recent movement records within the requested window (bounded low-read architecture).
 * 4. Aggregates movements into side-by-side Stock In (Received) and Stock Out (Issued) units by date.
 * 5. Returns chronological trend data sorted oldest to newest.
 */
export async function GET(request: NextRequest) {
  try {
    // 1. Authorize admin
    try {
      await requireAdmin(request);
    } catch (authError) {
      return NextResponse.json(
        {
          error:
            authError instanceof Error
              ? authError.message
              : "Authentication required to view analytics reports.",
        },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const startDateParam = searchParams.get("startDate")?.trim() || "";
    const endDateParam = searchParams.get("endDate")?.trim() || "";

    const cached = getCachedMovementChart(startDateParam, endDateParam);
    if (cached && !cached.stale) return NextResponse.json(cached.value);

    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection("inventory_movements");

    let hasDateFilter = false;

    // Apply start date filter
    if (startDateParam) {
      const parsedStart = new Date(`${startDateParam}T00:00:00.000Z`);
      if (!isNaN(parsedStart.getTime())) {
        query = query.where("timestamp", ">=", parsedStart);
        hasDateFilter = true;
      }
    }

    // Apply end date filter
    if (endDateParam) {
      const parsedEnd = new Date(`${endDateParam}T23:59:59.999Z`);
      if (!isNaN(parsedEnd.getTime())) {
        query = query.where("timestamp", "<=", parsedEnd);
        hasDateFilter = true;
      }
    }

    // Order by timestamp desc and keep the read bounded while covering normal 90-day activity.
    const movementsSnapshot = await query
      .orderBy("timestamp", "desc")
      .limit(500)
      .get();

    // Group movements by calendar date
    if (!movementsSnapshot.empty) {
      const dateMap = new Map<
        string,
        { rawDate: string; date: string; stockIn: number; stockOut: number; count: number }
      >();

      const currentYear = new Date().getFullYear();

      movementsSnapshot.docs.forEach((doc) => {
        const d = doc.data();
        const jsDate = toJsDate(d.timestamp ?? d.createdAt ?? d.date);
        if (!jsDate) return;

        const rawDate = jsDate.toISOString().slice(0, 10);
        const dateStr = jsDate.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          ...(jsDate.getUTCFullYear() !== currentYear ? { year: "2-digit" } : {}),
        });

        const existing = dateMap.get(rawDate) || {
          rawDate,
          date: dateStr,
          stockIn: 0,
          stockOut: 0,
          count: 0,
        };

        const quantity = Number(d.quantity);
        const delta = Number(d.delta);
        const qty = Number.isFinite(quantity) && quantity !== 0
          ? Math.abs(quantity)
          : Number.isFinite(delta)
            ? Math.abs(delta)
            : 0;
        const type = String(d.movementType || "").toLowerCase();
        const ref = String(d.reference || "").toLowerCase();

        const isDelete = type.includes("delete") || ref.includes("delete");
        const isCatalogEdit = type === "product_updated" || ref.includes("edit");

        if (!isDelete && !isCatalogEdit) {
          const isStockIn =
            type === "received" ||
            type === "stock_in" ||
            type === "stock-in" ||
            type === "in" ||
            type.includes("received") ||
            type.includes("initial") ||
            type.includes("opening") ||
            type === "variant_added" ||
            type === "product_created" ||
            delta > 0;

          if (isStockIn) {
            existing.stockIn += qty;
          } else if (
            type === "issued" ||
            type === "stock_out" ||
            type === "stock-out" ||
            type === "out" ||
            type.includes("issued") ||
            type.includes("sale") ||
            delta < 0
          ) {
            existing.stockOut += qty;
          }
        }
        if (qty > 0) existing.count += 1;

        dateMap.set(rawDate, existing);
      });

      // Sort chronologically from oldest date to newest date (left to right)
      const trendData = Array.from(dateMap.values()).sort((a, b) =>
        a.rawDate.localeCompare(b.rawDate)
      );

      const response = {
        type: "movement_trend",
        data: trendData,
        summary: {
          totalMovementDocsSampled: movementsSnapshot.size,
          hasMovements: trendData.some((item) => item.stockIn > 0 || item.stockOut > 0),
        },
      };
      setCachedMovementChart(startDateParam, endDateParam, response);
      return NextResponse.json(response);
    }

    // If date filter was applied and no movements matched, return empty trend data
    if (hasDateFilter) {
      const response = {
        type: "movement_trend",
        data: [],
        summary: {
          totalMovementDocsSampled: 0,
          hasMovements: false,
          message: "No stock movements recorded for the selected date range.",
        },
      };
      setCachedMovementChart(startDateParam, endDateParam, response);
      return NextResponse.json(response);
    }

    // Fallback: If no movements exist anywhere, return bounded snapshot from metadata
    const summaryDoc = await db.collection("metadata").doc("dashboard_summary").get();
    const countsDoc = await db.collection("metadata").doc("product_counts").get();

    const summary = summaryDoc.data() || {};
    const counts = countsDoc.data() || {};

    const response = {
      type: "snapshot_summary",
      data: [
        {
          metric: "Available Stock",
          value: Number(summary.availableStock || 0),
        },
        {
          metric: "Total Groups",
          value: Number(counts.totalGroups ?? summary.totalProducts ?? 0),
        },
        {
          metric: "Total Variants",
          value: Number(counts.totalVariants || 0),
        },
      ],
      summary: {
        totalMovementDocsSampled: 0,
        hasMovements: false,
        message:
          "No movement transactions recorded yet. Showing catalog snapshot projection.",
      },
    };
    setCachedMovementChart(startDateParam, endDateParam, response);
    return NextResponse.json(response);
  } catch (error) {
    console.error("Failed to fetch report chart data:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to generate inventory chart.",
      },
      { status: 500 }
    );
  }
}
