"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowDownLeft, ArrowUpRight, Loader2, X } from "lucide-react";
import { AdminModalBackdrop } from "./AdminModalBackdrop";
import { invalidateClientCache } from "@/lib/client-cache";
import { ProductGroup, ProductVariant } from "@/lib/validation";

type StockMovementModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (
    message: string,
    updateData?: {
      groupId: string;
      variantId: string;
      resultingStock: number;
      delta: number;
      movementApplied?: boolean;
      newCombinedStock?: number;
      variantFinish?: string;
      variantSize?: string;
    }
  ) => void;
  group: ProductGroup;
  variant: ProductVariant;
  defaultType?: "in" | "out";
};

export function StockMovementModal({
  isOpen,
  onClose,
  onSuccess,
  group,
  variant,
  defaultType = "in",
}: StockMovementModalProps) {
  const [movementType, setMovementType] = useState<"in" | "out">(defaultType);
  const [quantity, setQuantity] = useState<string>("");
  const [sellingPricePerUnit, setSellingPricePerUnit] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Persistent idempotency key per logical movement attempt (reused on network/server retries)
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    // Generate new key when dialog opens or target variant/type changes
    if (isOpen) {
      const randomPart = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
        : Math.random().toString(36).slice(2, 10);
      idempotencyKeyRef.current = `mov_${Date.now()}_${randomPart}`;
      setError(null);
    }
  }, [isOpen, variant.id, movementType]);

  if (!isOpen) return null;

  const currentAvailableStock = Number(variant.currentStock ?? variant.totalUnits ?? 0);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return; // Prevent double submission
    setError(null);

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
      setError("Please enter a valid whole number greater than 0.");
      return;
    }

    if (movementType === "out" && parsedQty > currentAvailableStock) {
      setError(
        `Cannot remove ${parsedQty} units. Current available stock is ${currentAvailableStock}.`
      );
      return;
    }

    const parsedSellingPricePerUnit = Number(sellingPricePerUnit);
    if (movementType === "out" && (!sellingPricePerUnit.trim() || !Number.isFinite(parsedSellingPricePerUnit) || parsedSellingPricePerUnit < 0)) {
      setError("Please enter a valid non-negative selling price per unit.");
      return;
    }
    const totalSellingAmount = parsedQty * parsedSellingPricePerUnit;

    setSubmitting(true);
    try {
      const effectiveGroupId = variant.groupId || group.id;

      // Use or initialize short unique idempotency key (guaranteed < 64 chars, max 128)
      if (!idempotencyKeyRef.current) {
        const randomPart = typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
          : Math.random().toString(36).slice(2, 10);
        idempotencyKeyRef.current = `mov_${Date.now()}_${randomPart}`;
      }
      const idempotencyKey = idempotencyKeyRef.current;

      const res = await fetch("/api/inventory/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId: effectiveGroupId,
          variantId: variant.id,
          type: movementType,
          quantity: parsedQty,
          ...(movementType === "out" ? { sellingPricePerUnit: parsedSellingPricePerUnit, totalSellingAmount } : {}),
          idempotencyKey,
        }),
      });

      // Safely parse JSON or text response to avoid "Unexpected end of JSON input"
      const contentType = res.headers.get("content-type") || "";
      const rawText = await res.text().catch(() => "");
      let body: any = {};

      if (rawText.trim() && contentType.includes("application/json")) {
        try {
          body = JSON.parse(rawText);
        } catch {
          body = { error: rawText.slice(0, 200) };
        }
      } else if (rawText.trim()) {
        body = { error: rawText.slice(0, 200) };
      }

      if (!res.ok) {
        throw new Error(
          body.error ||
          (res.status === 401
            ? "Session expired or unauthorized. Please re-login."
            : res.status === 409
              ? "Insufficient stock for this operation."
              : `Failed to record stock movement (HTTP ${res.status}).`)
        );
      }

      const resultingStock =
        typeof body.resultingStock === "number"
          ? body.resultingStock
          : movementType === "in"
            ? currentAvailableStock + parsedQty
            : Math.max(0, currentAvailableStock - parsedQty);

      idempotencyKeyRef.current = null;
      const delta = movementType === "in" ? parsedQty : -parsedQty;
      onSuccess(
        movementType === "in"
          ? `Added +${parsedQty} units to ${group.name} (${variant.finish} / ${variant.size}). New stock: ${resultingStock}.`
          : `Removed -${parsedQty} units from ${group.name} (${variant.finish} / ${variant.size}). New stock: ${resultingStock}.`,
        {
          groupId: body.groupId || effectiveGroupId || group.id,
          variantId: body.variantId || variant.id,
          resultingStock,
          delta,
          movementApplied: body.movementApplied !== false,
          newCombinedStock: typeof body.newCombinedStock === "number" ? body.newCombinedStock : undefined,
          variantFinish: variant.finish,
          variantSize: variant.size,
        }
      );
      invalidateClientCache("dashboard:");
      invalidateClientCache("inventory:");
      invalidateClientCache("products:");
      invalidateClientCache("movements:");
      window.dispatchEvent(new CustomEvent("inventory-movement-updated"));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record movement.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminModalBackdrop
      isOpen={isOpen}
      onClose={onClose}
      align="center"
      disabled={submitting}
      aria-labelledby="stock-movement-modal-title"
    >
      <div className="relative w-full max-w-md rounded-card border border-border bg-surface p-4 sm:p-6 shadow-2xl space-y-4 sm:space-y-5 max-h-[calc(100vh-2rem)] overflow-y-auto my-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div>
            <h3 id="stock-movement-modal-title" className="text-base font-bold text-ink">
              {movementType === "in" ? "Stock In" : "Stock Out"}
            </h3>
            <p className="text-xs text-muted">
              {group.name} — <span className="font-semibold text-ink">{variant.finish} / {variant.size}</span>
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={submitting}
            className="rounded-control p-1 text-muted hover:bg-page hover:text-ink transition-colors disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-control bg-red-50 p-3 text-xs text-red-700 border border-red-200">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Current Stock Banner */}
        <div className="flex items-center justify-between rounded-control bg-surface-muted p-3 text-xs border border-border">
          <span className="text-muted">Current Available Stock:</span>
          <span className="text-sm font-bold text-ink tabular-nums">
            {currentAvailableStock.toLocaleString()} units
          </span>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Movement Type Selector */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMovementType("in");
                setSellingPricePerUnit("");
              }}
              className={`flex items-center justify-center gap-2 rounded-control border p-2.5 text-xs font-semibold transition-all ${movementType === "in"
                ? "border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/20"
                : "border-border bg-white text-muted hover:bg-page hover:text-ink"
                }`}
            >
              <ArrowDownLeft size={16} className={movementType === "in" ? "text-emerald-600" : ""} />
              <span>Stock In (Add)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setError(null);
                setMovementType("out");
              }}
              className={`flex items-center justify-center gap-2 rounded-control border p-2.5 text-xs font-semibold transition-all ${movementType === "out"
                ? "border-amber-600 bg-amber-50 text-amber-800 ring-2 ring-amber-500/20"
                : "border-border bg-white text-muted hover:bg-page hover:text-ink"
                }`}
            >
              <ArrowUpRight size={16} className={movementType === "out" ? "text-amber-600" : ""} />
              <span>Stock Out (Subtract)</span>
            </button>
          </div>

          {/* Quantity Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ink">
              Quantity <span className="text-red-500">*</span>
            </label>
            <input
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(e) => {
                setError(null);
                setQuantity(e.target.value);
              }}
              placeholder="Enter quantity"
              className="h-10 w-full rounded-control border border-border px-3 text-xs text-ink outline-none focus:border-accent"
              required
              autoFocus
            />
            <p className="text-[11px] text-muted">
              {movementType === "in"
                ? `Resulting stock will be: ${currentAvailableStock + (Number(quantity) > 0 ? Number(quantity) : 0)} units`
                : `Resulting stock will be: ${Math.max(0, currentAvailableStock - (Number(quantity) > 0 ? Number(quantity) : 0))} units`}
            </p>
          </div>

          {movementType === "out" && (
            <div className="space-y-1.5">
              <label htmlFor="stock-out-selling-price" className="text-xs font-semibold text-ink">
                Selling Price (₹) / Per Unit <span className="text-red-500">*</span>
              </label>
              <input
                id="stock-out-selling-price"
                name="sellingPricePerUnit"
                aria-label="Selling Price (₹) / Per Unit"
                type="number"
                min="0"
                step="0.01"
                value={sellingPricePerUnit}
                onChange={(e) => {
                  setError(null);
                  setSellingPricePerUnit(e.target.value);
                }}
                placeholder="Enter price per unit"
                className="h-10 w-full rounded-control border border-border px-3 text-xs text-ink outline-none focus:border-accent"
                required
              />
              <p className="text-[11px] text-muted">
                Total Selling Amount: ₹{sellingPricePerUnit !== "" && Number(quantity) > 0 && Number.isFinite(Number(sellingPricePerUnit))
                  ? (Number(quantity) * Number(sellingPricePerUnit)).toFixed(2)
                  : "0.00"}
              </p>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2 border-t border-border">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-control border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-50"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-1.5 rounded-control px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${movementType === "in"
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-amber-600 hover:bg-amber-700"
                }`}
            >
              {submitting && <Loader2 size={13} className="animate-spin" />}
              <span>{submitting ? "Processing..." : movementType === "in" ? "Confirm Stock In" : "Confirm Stock Out"}</span>
            </button>
          </div>
        </form>
      </div>
    </AdminModalBackdrop>
  );
}
