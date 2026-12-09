"use client";

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { SafeProductImage } from "./SafeProductImage";
import { ImageData, ProductGroup, ProductVariant } from "@/lib/validation";
import { AdminModalBackdrop } from "./AdminModalBackdrop";

export type VariantFormEntry = {
  id: string;
  finish: string;
  size: string;
  totalUnits: string; // Empty string by default
  buyingPrice: string;
  netWeightPerUnit: string; // Empty string by default
  grossWeightPerUnit: string; // Empty string by default
  image?: ImageData | null;
  pendingImageFile?: File;
  imagePreviewUrl?: string;
  uploadingImage?: boolean;
};

export type AddVariantModalProps = {
  isOpen: boolean;
  onClose: () => void;
  group: ProductGroup | null;
  onSuccess: (
    newVariants: ProductVariant | ProductVariant[],
    meta: {
      groupId: string;
      totalVariants: number;
      combinedStock: number;
      totalUnits: number;
      message?: string;
    }
  ) => void;
};



function createDefaultVariantEntry(): VariantFormEntry {
  return {
    id: `form_var_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    finish: "",
    size: "",
    totalUnits: "",
    buyingPrice: "",
    netWeightPerUnit: "",
    grossWeightPerUnit: "",
    image: undefined,
    uploadingImage: false,
  };
}

export function AddVariantModal({
  isOpen,
  onClose,
  group,
  onSuccess,
}: AddVariantModalProps) {
  const [variantEntries, setVariantEntries] = useState<VariantFormEntry[]>([
    createDefaultVariantEntry(),
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  // Reset form when modal opens or group changes
  useEffect(() => {
    if (isOpen) {
      setVariantEntries([createDefaultVariantEntry()]);
      setError(null);
      setSubmitting(false);
    } else {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
    }
  }, [isOpen, group]);

  useEffect(() => () => {
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrlsRef.current.clear();
  }, []);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || !group) return null;

  const updateVariantEntry = (index: number, updates: Partial<VariantFormEntry>) => {
    setError(null);
    setVariantEntries((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...updates };
      return next;
    });
  };

  const handleAddAnotherVariant = () => {
    setError(null);
    setVariantEntries((prev) => [...prev, createDefaultVariantEntry()]);
  };

  const handleRemoveVariantEntry = (index: number) => {
    if (variantEntries.length <= 1) return;
    setError(null);
    setVariantEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const handleImageUpload = async (index: number, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError(`Variant #${index + 1}: Please select a JPEG, PNG, or WebP image.`);
      e.target.value = "";
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError(`Variant #${index + 1}: Image size must be less than 5 MB.`);
      e.target.value = "";
      return;
    }

    setError(null);
    updateVariantEntry(index, { uploadingImage: true });

    const previewUrl = URL.createObjectURL(file);
    previewUrlsRef.current.add(previewUrl);
    const previousPreview = variantEntries[index]?.imagePreviewUrl;
    if (previousPreview) {
      URL.revokeObjectURL(previousPreview);
      previewUrlsRef.current.delete(previousPreview);
    }
    updateVariantEntry(index, { pendingImageFile: file, imagePreviewUrl: previewUrl, uploadingImage: false });
    e.target.value = "";
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (variantEntries.length === 0) {
      setError("Please add at least one variant.");
      return;
    }

    // Validate all variant entries independently
    const validatedList: Array<{
      finish: string;
      size: string;
      totalUnits: number;
      buyingPrice: number;
      netWeightPerUnit: number;
      grossWeightPerUnit: number;
      image: ImageData | null;
      active: boolean;
    }> = [];

    const seenInBatch = new Set<string>();

    for (let i = 0; i < variantEntries.length; i++) {
      const entry = variantEntries[i];
      const prefix = variantEntries.length > 1 ? `Variant #${i + 1}: ` : "";

      const fTrimmed = entry.finish.trim();
      if (!fTrimmed) {
        setError(`${prefix}Finish is required.`);
        return;
      }

      const sTrimmed = entry.size.trim();
      if (!sTrimmed) {
        setError(`${prefix}Size is required.`);
        return;
      }

      // Check duplicate within the batch
      const batchKey = `${fTrimmed.toLowerCase()}__${sTrimmed.toLowerCase()}`;
      if (seenInBatch.has(batchKey)) {
        setError(
          `Duplicate variant in batch: multiple forms entered with finish "${fTrimmed}" and size "${sTrimmed}". Each variant must be unique.`
        );
        return;
      }
      seenInBatch.add(batchKey);

      // Check duplicate against existing parent product variants
      const isExistingDuplicate = group.variants.some(
        (v) =>
          (v.finish || "").trim().toLowerCase() === fTrimmed.toLowerCase() &&
          (v.size || "").trim().toLowerCase() === sTrimmed.toLowerCase()
      );
      if (isExistingDuplicate) {
        setError(
          `${prefix}A variant with finish "${fTrimmed}" and size "${sTrimmed}" already exists in this product.`
        );
        return;
      }

      if (entry.totalUnits.trim() === "") {
        setError(`${prefix}Total units is required.`);
        return;
      }
      const unitsNum = Number(entry.totalUnits);
      if (!Number.isInteger(unitsNum) || unitsNum < 0) {
        setError(`${prefix}Total units must be a non-negative whole number.`);
        return;
      }

      if (entry.buyingPrice.trim() === "") {
        setError(`${prefix}Buying Price per Unit is required.`);
        return;
      }
      const buyingPriceNum = Number(entry.buyingPrice);
      if (!Number.isFinite(buyingPriceNum) || buyingPriceNum < 0) {
        setError(`${prefix}Buying Price must be a valid non-negative amount.`);
        return;
      }

      if (entry.netWeightPerUnit.trim() === "") {
        setError(`${prefix}Net weight is required.`);
        return;
      }
      const netNum = Number(entry.netWeightPerUnit);
      if (!Number.isFinite(netNum) || netNum < 0) {
        setError(`${prefix}Net weight must be a non-negative number.`);
        return;
      }

      if (entry.grossWeightPerUnit.trim() === "") {
        setError(`${prefix}Gross weight is required.`);
        return;
      }
      const grossNum = Number(entry.grossWeightPerUnit);
      if (!Number.isFinite(grossNum) || grossNum < netNum) {
        setError(`${prefix}Gross weight cannot be less than net weight.`);
        return;
      }

      validatedList.push({
        finish: fTrimmed,
        size: sTrimmed,
        totalUnits: unitsNum,
        buyingPrice: buyingPriceNum,
        netWeightPerUnit: netNum,
        grossWeightPerUnit: grossNum,
        image: entry.image || null,
        active: true,
      });
    }

    setSubmitting(true);

    try {
      const targetDocId = group.variants[0]?.groupId || group.id;
      const formData = new FormData();
      formData.append("metadata", JSON.stringify({
        variants: validatedList.map((variant) => ({ ...variant, image: null })),
      }));
      variantEntries.forEach((entry, index) => {
        if (entry.pendingImageFile) formData.append(`variantImage_${index}`, entry.pendingImageFile);
      });

      const res = await fetch(`/api/products/${encodeURIComponent(targetDocId)}/variants`, {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to add product variant(s).");
      }

      onSuccess(data.variants || data.variant, {
        groupId: data.groupId || group.id,
        totalVariants: data.totalVariants,
        combinedStock: data.combinedStock,
        totalUnits: data.totalUnits,
        message: data.message,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add variant(s). Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminModalBackdrop
      isOpen={isOpen && !!group}
      onClose={onClose}
      align="center"
      disabled={submitting}
      aria-labelledby="add-variant-title"
    >
      <div className="relative w-full max-w-full sm:max-w-2xl rounded-card border border-border bg-surface p-4 sm:p-6 shadow-2xl max-h-[calc(100vh-1rem)] sm:max-h-[calc(100vh-2rem)] overflow-y-auto my-auto flex flex-col">
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-border pb-4 shrink-0 gap-2">
          <div>
            <h2 id="add-variant-title" className="text-base sm:text-lg font-bold text-ink">
              Add Variants
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Add one or more finish and size variants to the selected parent product.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            disabled={submitting}
            className="rounded-control p-1 text-muted hover:text-ink hover:bg-page transition-colors disabled:opacity-50 min-h-[32px] min-w-[32px] flex items-center justify-center shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Parent Product Info Banner */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-control border border-border bg-slate-50/80 p-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-control border border-border bg-surface flex items-center justify-center text-muted">
              <SafeProductImage
                src={group.image?.secure_url}
                alt={group.name}
                width={40}
                height={40}
                placeholderIconSize={16}
              />
            </div>
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Parent Product
              </span>
              <h3 className="text-sm font-bold text-ink">{group.name}</h3>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 self-start sm:self-auto rounded-control bg-surface border border-border px-2 py-1 text-[11px] font-medium text-ink shadow-2xs">
            <Layers size={12} className="text-muted" />
            {group.variantCount} {group.variantCount === 1 ? "variant" : "variants"}
          </span>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-control bg-red-50 p-3 text-xs text-red-800 border border-red-200 shrink-0">
            <AlertCircle size={15} className="mt-0.5 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4 flex-1 flex flex-col">
          {/* Variant Forms List */}
          <div className="space-y-4">
            {variantEntries.map((entry, index) => {
              const fileInputId = `variant-image-upload-${entry.id}`;

              return (
                <div
                  key={entry.id}
                  className="rounded-control border border-border bg-page/40 p-3.5 sm:p-4 space-y-3.5 relative"
                >
                  {/* Variant Form Header */}
                  <div className="flex items-center justify-between pb-2 border-b border-border/60">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary font-bold text-[10px]">
                        {index + 1}
                      </span>
                      <h4 className="text-xs font-bold text-ink">
                        {variantEntries.length > 1
                          ? `Variant #${index + 1}`
                          : "Variant Details"}
                      </h4>
                    </div>

                    {variantEntries.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove variant #${index + 1}`}
                        onClick={() => handleRemoveVariantEntry(index)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded-control transition-colors disabled:opacity-50"
                      >
                        <Trash2 size={13} />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>

                  {/* Row 1: Finish & Size */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor={`finish-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Finish <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`finish-${entry.id}`}
                        type="text"
                        value={entry.finish}
                        onChange={(e) =>
                          updateVariantEntry(index, { finish: e.target.value })
                        }
                        placeholder="e.g. Chrome, Matte Black"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={`size-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Size <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`size-${entry.id}`}
                        type="text"
                        value={entry.size}
                        onChange={(e) =>
                          updateVariantEntry(index, { size: e.target.value })
                        }
                        placeholder="e.g. 4 inch, 1/2 inch"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                    </div>
                  </div>

                  {/* Row 2: Total Units, Buying Price, Net Weight, Gross Weight */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor={`units-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Total Units <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`units-${entry.id}`}
                        type="number"
                        min="0"
                        step="1"
                        value={entry.totalUnits}
                        onChange={(e) =>
                          updateVariantEntry(index, { totalUnits: e.target.value })
                        }
                        placeholder="e.g. 50"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                      <p className="text-[10px] text-muted">Initial stock = units.</p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={`buying-price-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Buying Price (₹) <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`buying-price-${entry.id}`}
                        name={`buyingPrice-${entry.id}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={entry.buyingPrice}
                        onChange={(e) =>
                          updateVariantEntry(index, { buyingPrice: e.target.value })
                        }
                        placeholder="e.g. 99"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                      <p className="text-[10px] text-muted">Purchase cost per unit.</p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={`net-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Net Wt (kg) <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`net-${entry.id}`}
                        type="number"
                        min="0"
                        step="0.001"
                        value={entry.netWeightPerUnit}
                        onChange={(e) =>
                          updateVariantEntry(index, {
                            netWeightPerUnit: e.target.value,
                          })
                        }
                        placeholder="e.g. 0.75"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                      <p className="text-[10px] text-muted">Per unit weight.</p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={`gross-${entry.id}`}
                        className="text-xs font-semibold text-ink"
                      >
                        Gross Wt (kg) <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`gross-${entry.id}`}
                        type="number"
                        min="0"
                        step="0.001"
                        value={entry.grossWeightPerUnit}
                        onChange={(e) =>
                          updateVariantEntry(index, {
                            grossWeightPerUnit: e.target.value,
                          })
                        }
                        placeholder="e.g. 0.85"
                        disabled={submitting}
                        className="h-9 w-full rounded-control border border-border bg-white px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none disabled:bg-slate-100"
                        required
                      />
                      <p className="text-[10px] text-muted">&ge; Net weight.</p>
                    </div>
                  </div>

                  {/* Row 3: Independent Variant Image */}
                  <div className="space-y-1.5 pt-2 border-t border-border/50">
                    <label className="text-xs font-semibold text-ink">
                      Variant Image{" "}
                      <span className="text-muted font-normal">(optional)</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <div className="h-11 w-11 shrink-0 overflow-hidden rounded-control border border-border bg-surface flex items-center justify-center text-muted">
                        {entry.imagePreviewUrl ? (
                          <img src={entry.imagePreviewUrl} alt={`Variant ${entry.finish} thumbnail`} className="h-full w-full object-cover" />
                        ) : entry.uploadingImage ? (
                          <Loader2 size={16} className="animate-spin text-accent" />
                        ) : entry.image ? (
                          <SafeProductImage
                            src={entry.image.secure_url}
                            alt={`Variant ${entry.finish} thumbnail`}
                            width={44}
                            height={44}
                            placeholderIconSize={16}
                          />
                        ) : (
                          <ImagePlus size={16} className="text-muted" />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-page transition-colors shadow-2xs min-h-[32px]">
                          <Upload size={13} className="text-muted" />
                          <span>
                            {entry.image || entry.pendingImageFile ? "Replace Image" : "Upload Image"}
                          </span>
                          <input
                            id={fileInputId}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(e) => handleImageUpload(index, e)}
                            disabled={entry.uploadingImage || submitting}
                            className="hidden"
                          />
                        </label>

                        {(entry.image || entry.pendingImageFile) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (entry.imagePreviewUrl) {
                                URL.revokeObjectURL(entry.imagePreviewUrl);
                                previewUrlsRef.current.delete(entry.imagePreviewUrl);
                              }
                              updateVariantEntry(index, { image: undefined, pendingImageFile: undefined, imagePreviewUrl: undefined });
                            }}
                            disabled={submitting}
                            className="inline-flex items-center gap-1 rounded-control border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors min-h-[32px]"
                          >
                            <Trash2 size={13} />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* + Add Another Variant Button */}
          <div className="pt-2">
            <button
              type="button"
              onClick={handleAddAnotherVariant}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 rounded-control border border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[36px] w-full sm:w-auto"
            >
              <Plus size={14} />
              <span>Add Another Variant</span>
            </button>
          </div>

          {/* Footer Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 border-t border-border pt-4 mt-auto">
            <span className="text-xs text-muted text-center sm:text-left">
              {variantEntries.length === 1
                ? "1 variant to submit"
                : `${variantEntries.length} variants to submit`}
            </span>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="w-full sm:w-auto inline-flex items-center justify-center rounded-control border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-50 min-h-[36px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-control bg-primary px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors disabled:opacity-50 min-h-[36px]"
              >
                {submitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>
                      {variantEntries.length > 1
                        ? `Adding ${variantEntries.length} Variants...`
                        : "Adding Variant..."}
                    </span>
                  </>
                ) : (
                  <>
                    <Plus size={14} />
                    <span>
                      {variantEntries.length > 1
                        ? `Add ${variantEntries.length} Variants`
                        : "Add Variant"}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </AdminModalBackdrop>
  );
}
