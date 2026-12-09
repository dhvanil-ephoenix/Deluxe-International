import { ProductsView } from "@/components/admin/ProductsView";

export const metadata = {
  title: "Products Catalog | Deluxe Inventory",
  description: "Hardware inventory catalog with server-side pagination and real-time stock figures.",
};

export default function ProductsPage() {
  return <ProductsView />;
}
