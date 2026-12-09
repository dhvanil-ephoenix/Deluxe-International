import { InventoryView } from "@/components/admin/InventoryView";

export const metadata = {
  title: "Inventory Management | Deluxe Inventory",
  description: "Real-time variant-level stock management, weights, and low-read transactional ledger.",
};

export default function InventoryPage() {
  return <InventoryView />;
}
