"use client";

import { MovementHistoryTable } from "./MovementHistoryTable";
import { BarChart3 } from "lucide-react";
import { PageHeader } from "./PageHeader";

export function ReportsView() {
  return (
    <div className="space-y-4 sm:space-y-6 max-w-full min-w-0 overflow-x-hidden">
      <PageHeader eyebrow="ANALYTICS & REPORTS" title="Reports" subtitle="Review inventory movements and operational activity." icon={BarChart3} />

      {/* Movement History Ledger Table */}
      <section aria-labelledby="ledger-section-title" className="min-w-0 max-w-full">
        <h2 id="ledger-section-title" className="sr-only">
          Movement History Table
        </h2>
        <MovementHistoryTable />
      </section>
    </div>
  );
}
