/**
 * Activity Helpers
 * Pure utility functions for formatting and normalizing Recent Activity items
 * across the Admin Dashboard and ledger reports.
 */

export type ActivityItem = {
  id: string;
  productName: string;
  movementType: string;
  quantity: number | null;
  delta?: number | null;
  reason?: string;
  reference?: string;
  note?: string;
  resultingStock?: number | null;
  timestamp: string | null;
  finish?: string;
  size?: string;
};

export type ActivityBadgeInfo = {
  label: string;
  className: string;
  iconName: "PlusCircle" | "RefreshCw" | "Trash2" | "ArrowDownLeft" | "ArrowUpRight" | "Activity";
};

/**
 * Normalizes and categorizes the activity type based on movementType, reference, and note.
 * Accurately detects: Product Created, Variant Added, Product Updated, Variant Updated,
 * Product Deleted, Variant Deleted, Stock Received, Stock Dispatched, and Product Sale.
 */
export function getActivityBadgeInfo(
  type?: string | null,
  reference?: string | null,
  note?: string | null
): ActivityBadgeInfo {
  const t = (type || "").toLowerCase().trim();
  const ref = (reference || "").toLowerCase().trim();
  const n = (note || "").toLowerCase().trim();

  // 1. Variant Added
  if (
    t === "variant_added" ||
    ref === "variant added" ||
    ref === "variant add" ||
    n.includes("added variant") ||
    n.includes("for added variant") ||
    (t === "received" && n.includes("variant (") && !n.includes("new product"))
  ) {
    return {
      label: "Variant Added",
      iconName: "PlusCircle",
      className: "bg-teal-50 text-teal-700 border-teal-200",
    };
  }

  // 2. Product Created
  if (
    t === "product_created" ||
    ref === "product created" ||
    ref === "catalog add" ||
    n.includes("new product") ||
    n.includes("created new product") ||
    n.includes("catalog add") ||
    (t === "received" && ref === "initial stock" && n.includes("product with"))
  ) {
    return {
      label: "Product Created",
      iconName: "PlusCircle",
      className: "bg-blue-50 text-blue-700 border-blue-200",
    };
  }

  // 3. Variant Deleted
  if (
    t === "variant_deleted" ||
    ref === "variant deleted" ||
    (t.includes("delete") && (ref.includes("variant") || n.includes("deleted variant")))
  ) {
    return {
      label: "Variant Deleted",
      iconName: "Trash2",
      className: "bg-orange-50 text-orange-700 border-orange-200",
    };
  }

  // 4. Product Deleted
  if (
    t === "product_deleted" ||
    ref === "product deleted" ||
    t.includes("delete") ||
    ref.includes("delete") ||
    n.includes("deleted product")
  ) {
    return {
      label: "Product Deleted",
      iconName: "Trash2",
      className: "bg-rose-50 text-rose-700 border-rose-200",
    };
  }

  // 5. Variant Updated
  if (ref === "variant updated" || ref === "variant edit" || n.includes("updated variant")) {
    return {
      label: "Variant Updated",
      iconName: "RefreshCw",
      className: "bg-sky-50 text-sky-700 border-sky-200",
    };
  }

  // 6. Product Updated
  if (
    t === "product_updated" ||
    ref === "product updated" ||
    ref === "catalog edit" ||
    t.includes("update") ||
    ref.includes("edit") ||
    n.includes("updated")
  ) {
    return {
      label: "Product Updated",
      iconName: "RefreshCw",
      className: "bg-indigo-50 text-indigo-700 border-indigo-200",
    };
  }

  // 7. Product Sale / Stock Dispatched
  if (t.includes("sale") || ref.includes("sale")) {
    return {
      label: "Product Sale",
      iconName: "ArrowUpRight",
      className: "bg-amber-50 text-amber-700 border-amber-200",
    };
  }
  if (t === "issued" || t.includes("out") || ref.includes("dispatch")) {
    return {
      label: "Stock Dispatched",
      iconName: "ArrowUpRight",
      className: "bg-amber-50 text-amber-700 border-amber-200",
    };
  }

  // 8. Stock Received
  if (t === "received" || t.includes("in") || ref.includes("received") || ref === "initial stock") {
    return {
      label: "Stock Received",
      iconName: "ArrowDownLeft",
      className: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }

  // Fallback
  return {
    label: "Product Activity",
    iconName: "Activity",
    className: "bg-slate-50 text-slate-700 border-slate-200",
  };
}

/**
 * Returns formatted "Finish / Size" or consistent fallback "Not available".
 */
export function formatFinishSize(finish?: string | null, size?: string | null): string {
  const clean = (val?: string | null) => {
    if (!val) return null;
    const t = val.trim();
    if (
      !t ||
      t === "—" ||
      t === "-" ||
      t.toLowerCase() === "null" ||
      t.toLowerCase() === "undefined" ||
      t.toLowerCase() === "not available" ||
      t.toLowerCase() === "n/a"
    ) {
      return null;
    }
    return t;
  };

  const f = clean(finish);
  const s = clean(size);

  if (f && s) return `${f} / ${s}`;
  if (f) return f;
  if (s) return s;
  return "Not available";
}

/**
 * Returns formatted activity note/description or consistent fallback "Not available".
 */
export function formatActivityNote(
  note?: string | null,
  reference?: string | null,
  reason?: string | null
): string {
  const clean = (val?: string | null) => {
    if (!val) return null;
    const t = val.trim();
    if (
      !t ||
      t === "—" ||
      t === "-" ||
      t.toLowerCase() === "null" ||
      t.toLowerCase() === "undefined" ||
      t.toLowerCase() === "not available" ||
      t.toLowerCase() === "n/a"
    ) {
      return null;
    }
    return t;
  };

  const n = clean(note);
  const r = clean(reference);
  const rs = clean(reason);

  if (n) return n;
  if (r) return r;
  if (rs) return rs;
  return "Not available";
}

/**
 * Formats quantity with sign (+ / -) and unit label, or fallback "Not available".
 */
export function formatQuantity(
  quantity: number | null | undefined,
  movementType?: string | null,
  delta?: number | null
): string {
  if (quantity === null || quantity === undefined || isNaN(Number(quantity))) {
    return "Not available";
  }

  const q = Number(quantity);
  const t = (movementType || "").toLowerCase().trim();
  const isNeg =
    (delta !== null && delta !== undefined && delta < 0) ||
    t.includes("issued") ||
    t.includes("sale") ||
    t.includes("out") ||
    t.includes("delete");

  if (q === 0) return "0 units";
  const sign = isNeg ? "-" : "+";
  return `${sign}${Math.abs(q).toLocaleString()} units`;
}

/**
 * Formats ISO timestamp to localized readable string, or fallback "Not available".
 */
export function formatActivityDate(timestamp?: string | null): string {
  if (!timestamp) return "Not available";
  try {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return "Not available";
    return (
      d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
      " " +
      d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    );
  } catch {
    return "Not available";
  }
}

/**
 * Normalizes raw API movement ledger records into consistent ActivityItem objects.
 */
export function mapMovementToActivityItem(m: any): ActivityItem {
  return {
    id: m.id || m.movementId || `act_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    productName: (m.productName || "").trim() || "Product",
    movementType: m.movementType || "received",
    quantity: typeof m.quantity === "number" ? m.quantity : (typeof m.delta === "number" ? Math.abs(m.delta) : null),
    delta: typeof m.delta === "number" ? m.delta : null,
    reason: m.note || m.reference || undefined,
    reference: m.reference || undefined,
    note: m.note || undefined,
    resultingStock: typeof m.resultingStock === "number" ? m.resultingStock : null,
    timestamp: m.timestamp || null,
    finish: m.finish || undefined,
    size: m.size || undefined,
  };
}
