import { ImportView } from "@/components/admin/ImportView";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Import Products | Deluxe Inventory",
  description: "Batch import product groups and finish/size variants from Excel or CSV files.",
};

export default function ImportPage() {
  return <ImportView />;
}
