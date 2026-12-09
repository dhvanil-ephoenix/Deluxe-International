export type DashboardMetric = {
  label: string;
  value: number;
};

export type DashboardProduct = {
  id: string;
  name: string;
  sku: string;
  category: string;
  imageUrl?: string;
  stock: number;
  threshold: number;
};

export type DashboardActivity = {
  id: string;
  title: string;
  detail: string;
  timestamp: string | null;
  type: "sale" | "purchase" | "movement";
  productName?: string;
  finish?: string;
  size?: string;
  movementType?: string;
  quantity?: number;
  adminEmail?: string;
};

export type DashboardResponse = {
  summary: {
    totalProducts: number;
    totalStockQuantity: number;
    lowStockItems: number;
    outOfStockItems: number;
    totalCategories: number;
    totalSuppliers: number;
    todaysSales: number;
    monthlySales: number;
    monthlyPurchases: number;
    revenue: number;
    updatedAt: string | null;
  };
  salesOverview: DashboardMetric[];
  inventoryStatus: DashboardMetric[];
  recentSales: DashboardActivity[];
  recentPurchases: DashboardActivity[];
  recentMovements: DashboardActivity[];
  lowStockProducts: DashboardProduct[];
};
