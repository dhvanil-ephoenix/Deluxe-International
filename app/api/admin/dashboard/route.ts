import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { beginDashboardRefresh, endDashboardRefresh, getCachedDashboard, getOrBuildDashboard, setCachedDashboard } from "@/lib/dashboard-cache";
import { isDashboardSummaryReconciled, reconcileDashboardSummary } from "@/lib/dashboard-summary-reconcile";
import type { DashboardActivity, DashboardMetric, DashboardProduct, DashboardResponse } from "@/types/dashboard";

export const dynamic = "force-dynamic";

function numberValue(...values: unknown[]) {
  const value = values.find((candidate) => typeof candidate === "number" && Number.isFinite(candidate));
  return typeof value === "number" ? value : 0;
}

function timestampToIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }
  return null;
}

function normalizeMetrics(value: unknown): DashboardMetric[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const label = typeof record.label === "string" ? record.label : typeof record.month === "string" ? record.month : "";
    return label ? [{ label, value: numberValue(record.value, record.sales, record.amount) }] : [];
  });
}

function normalizeActivities(snapshot: FirebaseFirestore.QuerySnapshot, type: DashboardActivity["type"]): DashboardActivity[] {
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    const name = String(data.productName ?? data.product ?? data.name ?? "Inventory update");
    const amount = numberValue(data.total, data.amount, data.value, data.quantity);
    return {
      id: doc.id,
      title: type === "sale" ? "Sale recorded" : type === "purchase" ? "Purchase recorded" : String(data.movementType ?? "Stock movement"),
      detail: `${name}${amount ? ` · ${amount.toLocaleString()} ${type === "movement" ? "units" : ""}` : ""}`.trim(),
      timestamp: timestampToIso(data.timestamp ?? data.createdAt ?? data.date),
      type,
    };
  });
}

function normalizeMovementActivities(snapshot: FirebaseFirestore.QuerySnapshot): DashboardActivity[] {
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      title: String(data.movementType ?? "Stock movement"),
      detail: String(data.productName ?? data.product ?? data.name ?? "Inventory update"),
      timestamp: timestampToIso(data.timestamp ?? data.createdAt ?? data.date),
      type: "movement",
      productName: String(data.productName ?? data.product ?? data.name ?? "Inventory update"),
      finish: String(data.finish ?? "—"),
      size: String(data.size ?? "—"),
      movementType: String(data.movementType ?? "received"),
      quantity: numberValue(data.quantity, data.delta),
      adminEmail: String(data.adminEmail ?? ""),
    };
  });
}

async function buildDashboardResponse(): Promise<DashboardResponse> {
  const db = getAdminDb();
  let [summaryDoc, movements] = await Promise.all([
    db.collection("metadata").doc("dashboard_summary").get(),
    db.collection("inventory_movements").orderBy("timestamp", "desc").limit(8).get(),
  ]);

  if (!isDashboardSummaryReconciled((summaryDoc.data() ?? {}) as Record<string, any>)) {
    await reconcileDashboardSummary(db);
    summaryDoc = await db.collection("metadata").doc("dashboard_summary").get();
  }

  const data = summaryDoc.data() ?? {};
  const lowStockItems = numberValue(data.lowStockVariantCount);
  const outOfStockItems = numberValue(data.outOfStockVariantCount);
  const totalVariants = numberValue(data.totalVariants, data.totalVariantCount);
  const inStockItems = typeof data.inStockVariantCount === "number"
    ? data.inStockVariantCount
    : Math.max(0, totalVariants - lowStockItems - outOfStockItems);
  const salesOverview = normalizeMetrics(data.salesOverview ?? data.salesByMonth);
  const response: DashboardResponse = {
    summary: {
      totalProducts: numberValue(data.totalProducts, data.totalGroups),
      totalStockQuantity: numberValue(data.totalStockQuantity, data.availableStock),
      lowStockItems,
      outOfStockItems,
      totalCategories: numberValue(data.totalCategories),
      totalSuppliers: numberValue(data.totalSuppliers),
      todaysSales: numberValue(data.todaysSales),
      monthlySales: numberValue(data.monthlySales),
      monthlyPurchases: numberValue(data.monthlyPurchases),
      revenue: numberValue(data.revenue),
      updatedAt: timestampToIso(data.updatedAt),
    },
    salesOverview: salesOverview.length ? salesOverview : [{ label: "Current month", value: numberValue(data.monthlySales, data.revenue) }],
    inventoryStatus: [],
    recentSales: [],
    recentPurchases: [],
    recentMovements: normalizeMovementActivities(movements),
      lowStockProducts: Array.isArray(data.lowStockProducts) ? data.lowStockProducts as DashboardProduct[] : [],
  };

  return response;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const cached = getCachedDashboard();
    if (cached && !cached.stale) return NextResponse.json(cached.value);
    if (cached?.stale) {
      if (beginDashboardRefresh()) {
        void buildDashboardResponse()
          .then(setCachedDashboard)
          .catch((error) => console.error("Failed to refresh stale dashboard cache:", error))
          .finally(endDashboardRefresh);
      }
      return NextResponse.json(cached.value, { headers: { "x-dashboard-cache": "stale" } });
    }
    const response = await getOrBuildDashboard(buildDashboardResponse);
    return NextResponse.json(response);
  } catch (error) {
    console.error("Failed to load dashboard:", error);
    return NextResponse.json({ error: "Failed to load dashboard data." }, { status: 500 });
  }
}
