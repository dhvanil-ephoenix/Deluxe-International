"use client";

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertCircle,
  Check,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { SafeProductImage } from "./SafeProductImage";
import { ImageData, ProductGroup, VariantItemInput } from "@/lib/validation";
import { AdminModalBackdrop } from "./AdminModalBackdrop";

type ProductGroupModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (
    message: string,
    updatedStock?: { groupId: string; combinedStock: number; totalUnits: number }
  ) => void;
  initialGroup?: ProductGroup | null;
  selectedVariantId?: string | null;
};

type FormVariantRow = {
  id?: string;
  finish: string;
  size: string;
  totalUnits: string;
  buyingPrice: string;
  netWeightPerUnit: string;
  grossWeightPerUnit: string;
  image?: ImageData;
  pendingImageFile?: File;
  imagePreviewUrl?: string;
  removeImage?: boolean;
};



export function ProductGroupModal({
  isOpen,
  onClose,
  onSuccess,
  initialGroup,
  selectedVariantId,
}: ProductGroupModalProps) {
  const isEditing = Boolean(initialGroup?.id);

  // Group fields (Primary Product Image is strictly product-level, never copied to variants)
  const [productName, setProductName] = useState<string>(() => initialGroup?.name || "");
  const [groupImage, setGroupImage] = useState<ImageData | undefined>(() => initialGroup?.image || undefined);
  const [pendingGroupImage, setPendingGroupImage] = useState<File | null>(null);
  const [groupImagePreview, setGroupImagePreview] = useState<string | null>(null);
  const [removeGroupImage, setRemoveGroupImage] = useState(false);
  const [uploadingGroupImage, setUploadingGroupImage] = useState(false);
  const [uploadingVariantIdx, setUploadingVariantIdx] = useState<number | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  // Variants list
  const [variants, setVariants] = useState<FormVariantRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync state when modal opens or initialGroup/selectedVariantId changes
  useEffect(() => {
    if (isOpen) {
      setProductName(initialGroup?.name || "");
      setGroupImage(initialGroup?.image || undefined);
      setPendingGroupImage(null);
      setGroupImagePreview(null);
      setRemoveGroupImage(false);
      setImageLoadFailed(false);
      setError(null);

      if (initialGroup?.variants && initialGroup.variants.length > 0) {
        // If editing a specific variant, show ONLY that variant in the form
        if (selectedVariantId) {
          const targetVariant = initialGroup.variants.find((v) => v.id === selectedVariantId);
          if (targetVariant) {
            // Variant initializes strictly with its own independent image URL (never the primary or sibling image)
            setVariants([
              {
                id: targetVariant.id,
                finish: targetVariant.finish || "",
                size: targetVariant.size || "",
                totalUnits: String(targetVariant.totalUnits ?? 0),
                buyingPrice: targetVariant.buyingPrice === undefined ? "" : String(targetVariant.buyingPrice),
                netWeightPerUnit: String(targetVariant.netWeightPerUnit ?? 0),
                grossWeightPerUnit: String(targetVariant.grossWeightPerUnit ?? 0),
                image: targetVariant.image && targetVariant.image.secure_url ? targetVariant.image : undefined,
                removeImage: false,
              },
            ]);
            return;
          }
        }

        // Otherwise (full group edit or create), populate all variants with their own images
        setVariants(
          initialGroup.variants.map((v) => ({
            id: v.id,
            finish: v.finish || "",
            size: v.size || "",
            totalUnits: String(v.totalUnits ?? 0),
            buyingPrice: v.buyingPrice === undefined ? "" : String(v.buyingPrice),
            netWeightPerUnit: String(v.netWeightPerUnit ?? 0),
            grossWeightPerUnit: String(v.grossWeightPerUnit ?? 0),
            image: v.image && v.image.secure_url ? v.image : undefined,
            removeImage: false,
          }))
        );
      } else {
        setVariants([
          {
            finish: "",
            size: "",
            totalUnits: "",
            buyingPrice: "",
            netWeightPerUnit: "",
            grossWeightPerUnit: "",
            image: undefined,
            removeImage: false,
          },
        ]);
      }
    } else {
      // Clean up when modal closes to prevent stale state
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
      if (groupImagePreview) URL.revokeObjectURL(groupImagePreview);
      variants.forEach((variant) => {
        if (variant.imagePreviewUrl) URL.revokeObjectURL(variant.imagePreviewUrl);
      });
      setGroupImage(undefined);
      setPendingGroupImage(null);
      setGroupImagePreview(null);
      setRemoveGroupImage(false);
      setVariants([]);
      setProductName("");
      setError(null);
    }
  }, [isOpen, initialGroup, selectedVariantId]);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, saving, onClose]);

  useEffect(() => () => {
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrlsRef.current.clear();
  }, []);

  if (!isOpen) return null;

  // Add new variant row
  const addVariantRow = () => {
    setVariants((prev) => [
      ...prev,
      {
        finish: "",
        size: "",
        totalUnits: "",
        buyingPrice: "",
        netWeightPerUnit: "",
        grossWeightPerUnit: "",
        image: undefined,
        removeImage: false,
      },
    ]);
  };

  // Remove variant row
  const removeVariantRow = (index: number) => {
    if (variants.length <= 1) {
      setError("A product group must have at least one variant.");
      return;
    }
    setError(null);
    setVariants((prev) => prev.filter((_, idx) => idx !== index));
  };

  // Update specific variant field
  const updateVariantField = (
    index: number,
    field: keyof FormVariantRow,
    value: string
  ) => {
    setError(null);
    setVariants((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  // Cloudinary Image Upload
  const handleImageFileChange = async (
    e: ChangeEvent<HTMLInputElement>,
    target: "group" | number
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Please select a JPEG, PNG, or WebP image.");
      e.target.value = "";
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("Image size must be less than 5 MB.");
      e.target.value = "";
      return;
    }

    setError(null);
    if (target === "group") {
      setUploadingGroupImage(true);
    } else {
      setUploadingVariantIdx(target);
    }

    const previewUrl = URL.createObjectURL(file);
    previewUrlsRef.current.add(previewUrl);
    if (target === "group") {
      if (groupImagePreview) {
        URL.revokeObjectURL(groupImagePreview);
        previewUrlsRef.current.delete(groupImagePreview);
      }
      setPendingGroupImage(file);
      setGroupImagePreview(previewUrl);
      setRemoveGroupImage(false);
      setUploadingGroupImage(false);
    } else {
      setVariants((prev) => {
        const copy = [...prev];
        if (copy[target].imagePreviewUrl) {
          URL.revokeObjectURL(copy[target].imagePreviewUrl!);
          previewUrlsRef.current.delete(copy[target].imagePreviewUrl!);
        }
        copy[target] = { ...copy[target], pendingImageFile: file, imagePreviewUrl: previewUrl, removeImage: false };
        return copy;
      });
      setUploadingVariantIdx(null);
    }
    e.target.value = "";
  };

  // Submit Handler
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = productName.trim();
    if (!trimmedName) {
      setError("Product Name is required.");
      return;
    }

    if (variants.length === 0) {
      setError("At least one variant is required.");
      return;
    }

    // Validate variants & uniqueness
    const seenCombos = new Set<string>();
    const preparedVariants: VariantItemInput[] = [];

    for (let i = 0; i < variants.length; i++) {
      const row = variants[i];
      const finish = row.finish.trim();
      const size = row.size.trim();

      if (!finish || !size) {
        setError(`Variant #${i + 1}: Both Finish and Size are required.`);
        return;
      }

      const combo = `${finish.toLowerCase()}:::${size.toLowerCase()}`;
      if (seenCombos.has(combo)) {
        setError(`Variant #${i + 1}: Finish "${finish}" and Size "${size}" combination is duplicated.`);
        return;
      }
      seenCombos.add(combo);

      if (!row.totalUnits || !row.totalUnits.trim()) {
        setError(`Variant #${i + 1}: Total units is required.`);
        return;
      }

      if (!row.netWeightPerUnit || !row.netWeightPerUnit.trim()) {
        setError(`Variant #${i + 1}: Net weight is required.`);
        return;
      }

      if (!row.grossWeightPerUnit || !row.grossWeightPerUnit.trim()) {
        setError(`Variant #${i + 1}: Gross weight is required.`);
        return;
      }

      const totalUnits = Number(row.totalUnits);
      if (!isEditing && row.buyingPrice.trim() === "") {
        setError(`Variant #${i + 1}: Buying Price per Unit is required.`);
        return;
      }
      const buyingPrice = row.buyingPrice.trim() === "" ? undefined : Number(row.buyingPrice);
      if (buyingPrice !== undefined && (!Number.isFinite(buyingPrice) || buyingPrice < 0)) {
        setError(`Variant #${i + 1}: Buying Price must be a valid non-negative amount.`);
        return;
      }
      const netWeight = Number(row.netWeightPerUnit);
      const grossWeight = Number(row.grossWeightPerUnit);

      if (!Number.isInteger(totalUnits) || totalUnits < 0) {
        setError(`Variant #${i + 1}: Total units must be a non-negative whole number.`);
        return;
      }

      if (!Number.isFinite(netWeight) || netWeight < 0) {
        setError(`Variant #${i + 1}: Net weight must be a valid non-negative number.`);
        return;
      }

      if (!Number.isFinite(grossWeight) || grossWeight < netWeight) {
        setError(
          `Variant #${i + 1}: Gross weight (${grossWeight} kg) cannot be less than Net weight (${netWeight} kg).`
        );
        return;
      }

      preparedVariants.push({
        id: row.id,
        finish,
        size,
        totalUnits,
        buyingPrice,
        netWeightPerUnit: netWeight,
        grossWeightPerUnit: grossWeight,
        image: row.pendingImageFile || row.removeImage ? null : (row.image && row.image.secure_url ? row.image : undefined),
      });
    }

    setSaving(true);
    try {
      // Authoritative parent document ID
      const selectedVarObj = selectedVariantId
        ? initialGroup?.variants?.find((v) => v.id === selectedVariantId)
        : null;

      const targetDocId =
        (selectedVarObj?.groupId && !selectedVarObj.groupId.startsWith("name:"))
          ? selectedVarObj.groupId
          : (initialGroup?.variants?.[0]?.groupId && !initialGroup.variants[0].groupId.startsWith("name:"))
            ? initialGroup.variants[0].groupId
            : (initialGroup?.id && !initialGroup.id.startsWith("name:")
              ? initialGroup.id
              : selectedVarObj?.groupId || initialGroup?.variants?.[0]?.groupId || initialGroup?.id || "");

      if (isEditing && targetDocId && selectedVariantId) {
        // Targeted Variant Edit: calls PATCH /api/products/[id] to update only the selected variant
        // Sends ONLY the variant's own image; never copies the group's primary image
        const editedVar = preparedVariants[0];
        const variantFormData = new FormData();
        variantFormData.append("metadata", JSON.stringify({
          variantId: selectedVariantId,
          finish: editedVar.finish,
          size: editedVar.size,
          totalUnits: editedVar.totalUnits,
          buyingPrice: editedVar.buyingPrice,
          netWeightPerUnit: editedVar.netWeightPerUnit,
          grossWeightPerUnit: editedVar.grossWeightPerUnit,
          image: editedVar.image || null,
        }));
        if (variants[0].pendingImageFile) variantFormData.append("variantImage", variants[0].pendingImageFile);
        const res = await fetch(`/api/products/${encodeURIComponent(targetDocId)}`, {
          method: "PATCH",
          body: variantFormData,
        });

        const body = await res.json();
        if (!res.ok) {
          throw new Error(body.error || "Failed to update product variant.");
        }

        onSuccess(
          body.message || `Variant "${editedVar.finish} / ${editedVar.size}" updated successfully.`,
          {
            groupId: targetDocId,
            combinedStock: body.combinedStock,
            totalUnits: body.totalUnits,
          }
        );
        onClose();
        return;
      }

      // Group-level save (Add product or full group update)
      // Stores primary product image at document level, and each variant's own image in variants array
      const endpoint = isEditing && targetDocId
        ? `/api/products/${encodeURIComponent(targetDocId)}`
        : "/api/products";
      const method = isEditing && targetDocId ? "PUT" : "POST";

      const productFormData = new FormData();
      productFormData.append("metadata", JSON.stringify({
        id: targetDocId,
        name: trimmedName,
        image: pendingGroupImage || removeGroupImage ? null : (groupImage || null),
        variants: preparedVariants,
      }));
      if (pendingGroupImage) productFormData.append("productImage", pendingGroupImage);
      variants.forEach((variant, index) => {
        if (variant.pendingImageFile) productFormData.append(`variantImage_${index}`, variant.pendingImageFile);
      });

      const res = await fetch(endpoint, {
        method,
        body: productFormData,
      });

      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.error || "Failed to save product group.");
      }

      onSuccess(
        isEditing
          ? `Product "${trimmedName}" updated successfully.`
          : `Product "${trimmedName}" created with ${preparedVariants.length} variant(s).`,
        isEditing
          ? {
              groupId: targetDocId,
              combinedStock: body.combinedStock,
              totalUnits: body.totalUnits,
            }
          : undefined
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save product.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModalBackdrop
      isOpen={isOpen}
      onClose={onClose}
      align="start"
      disabled={saving}
      aria-labelledby="product-group-modal-title"
    >
      <div className="relative w-full max-w-full sm:max-w-2xl lg:max-w-5xl max-h-[calc(100vh-1rem)] sm:max-h-[calc(100vh-2rem)] lg:max-h-[calc(100vh-3rem)] flex flex-col rounded-card border border-border bg-surface shadow-2xl overflow-hidden my-auto sm:my-0">
        {/* Header - Pinned at top */}
        <div className="shrink-0 flex items-start justify-between border-b border-border px-4 sm:px-6 py-3.5 sm:py-4 bg-surface gap-2">
          <div className="pr-1">
            <h2 id="product-group-modal-title" className="text-base sm:text-lg font-bold text-ink">
              {isEditing
                ? selectedVariantId
                  ? "Edit Product Variant"
                  : "Edit Product Group"
                : "Add Product"}
            </h2>
            <p className="text-xs text-muted mt-0.5 line-clamp-2 sm:line-clamp-none">
              {selectedVariantId
                ? "Modify Finish, Size, Total Units, Weights, or Image for this specific variant."
                : "Define product title, optional primary thumbnail, and individual Finish × Size variants with independent images."}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={saving}
            className="rounded-control p-1.5 text-muted hover:bg-page hover:text-ink transition-colors disabled:opacity-50 shrink-0 min-h-[32px] min-w-[32px] flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Container */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          {/* Scrollable Form Body with internal scrolling */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6">
            {error && (
              <div className="flex items-start gap-2.5 rounded-control bg-red-50 p-3.5 text-xs text-red-700 border border-red-200">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Group details */}
            <div className={`grid grid-cols-1 ${selectedVariantId ? "sm:grid-cols-1" : "sm:grid-cols-3"} gap-4`}>
              <div className={`${selectedVariantId ? "sm:col-span-1" : "sm:col-span-2"} space-y-1.5`}>
                <label className="text-xs font-semibold text-ink">
                  Product Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => {
                    setError(null);
                    setProductName(e.target.value);
                  }}
                  disabled={Boolean(selectedVariantId)}
                  placeholder="e.g. DI 1001 Mortise Handle"
                  className={`h-10 w-full rounded-control border border-border px-3 text-xs text-ink outline-none ${selectedVariantId ? "bg-surface-muted cursor-not-allowed text-muted" : "focus:border-accent"
                    }`}
                  required
                />
              </div>

              {/* Primary Product Image is strictly a product-level thumbnail, displayed only when adding/editing the product group */}
              {!selectedVariantId && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-ink">
                    Primary Product Image
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                      {uploadingGroupImage ? (
                        <Loader2 size={18} className="animate-spin text-accent" />
                      ) : groupImagePreview ? (
                          <img src={groupImagePreview} alt="Primary Product Thumbnail" className="h-full w-full object-cover" />
                        ) : (
                          <SafeProductImage
                            src={groupImage?.secure_url}
                            alt="Primary Product Thumbnail"
                            width={48}
                            height={48}
                          />
                        )}
                    </div>
                    <label className="inline-flex h-8 items-center gap-1.5 rounded-control border border-border bg-white px-3 text-xs font-medium text-ink hover:bg-page cursor-pointer transition-colors min-h-[32px]">
                      <Upload size={13} />
                      <span>{groupImage || pendingGroupImage ? "Change" : "Upload"}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleImageFileChange(e, "group")}
                        disabled={uploadingGroupImage}
                      />
                    </label>
                    {(groupImage || pendingGroupImage) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (groupImagePreview) {
                            URL.revokeObjectURL(groupImagePreview);
                            previewUrlsRef.current.delete(groupImagePreview);
                          }
                          setGroupImage(undefined);
                          setPendingGroupImage(null);
                          setGroupImagePreview(null);
                          setRemoveGroupImage(true);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-control border border-border bg-white px-2.5 text-xs font-medium text-muted hover:text-red-600 hover:bg-red-50 transition-colors min-h-[32px]"
                        title="Remove primary product image"
                      >
                        <Trash2 size={13} />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Variants section */}
            <div className="space-y-3 border-t border-border pt-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  {selectedVariantId ? "Selected Variant Details" : "Variants"}
                </h3>
                <p className="text-xs text-muted">
                  {selectedVariantId
                    ? "Modify Finish, Size, Total Units, Weights, or Image for this specific variant."
                    : "Add distinct Finish, Size, Units, Weights (kg), and independent variant images."}
                </p>
              </div>

              {/* Variants table rows */}
              <div className="space-y-3">
                {variants.map((v, idx) => {
                  const isSelected = selectedVariantId && v.id === selectedVariantId;
                  return (
                    <div
                      key={idx}
                      className={`rounded-card border p-3.5 sm:p-4 shadow-sm space-y-3 transition-colors ${isSelected
                        ? "border-accent bg-blue-50/30 ring-1 ring-accent"
                        : "border-border bg-surface"
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-ink uppercase tracking-wider">
                            Variant #{idx + 1}
                          </span>
                          {isSelected && (
                            <span className="rounded bg-accent/10 px-2 py-0.5 text-[10px] font-bold text-accent uppercase">
                              Currently Selected
                            </span>
                          )}
                        </div>
                        {!selectedVariantId && variants.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove variant ${idx + 1}`}
                            onClick={() => removeVariantRow(idx)}
                            className="rounded-control p-1 text-red-500 hover:bg-red-50 transition-colors min-h-[28px] min-w-[28px] flex items-center justify-center"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-stretch sm:items-end">
                        {/* Finish */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-ink">
                            Finish <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="text"
                            value={v.finish}
                            onChange={(e) => updateVariantField(idx, "finish", e.target.value)}
                            placeholder="e.g. Chrome"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required
                          />
                        </div>

                        {/* Size */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-ink">
                            Size <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="text"
                            value={v.size}
                            onChange={(e) => updateVariantField(idx, "size", e.target.value)}
                            placeholder="e.g. 1/2 inch"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required
                          />
                        </div>

                        {/* Total Units */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-ink">
                            Total Units <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={v.totalUnits}
                            onChange={(e) => updateVariantField(idx, "totalUnits", e.target.value)}
                            placeholder="e.g. 100"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required
                          />
                        </div>

                        {/* Buying Price */}
                        <div className="space-y-1">
                          <label htmlFor={`buying-price-${idx}`} className="text-[11px] font-semibold text-ink">
                            Buying Price (₹) {!isEditing && <span className="text-red-500">*</span>}
                          </label>
                          <input
                            id={`buying-price-${idx}`}
                            name={`buyingPrice-${idx}`}
                            type="number"
                            min="0"
                            step="0.01"
                            value={v.buyingPrice}
                            onChange={(e) => updateVariantField(idx, "buyingPrice", e.target.value)}
                            placeholder="e.g. 99"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required={!isEditing}
                          />
                        </div>

                        {/* Net Weight */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-ink">
                            Net Wt / Unit (kg) <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.001"
                            value={v.netWeightPerUnit}
                            onChange={(e) => updateVariantField(idx, "netWeightPerUnit", e.target.value)}
                            placeholder="e.g. 0.250"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required
                          />
                        </div>

                        {/* Gross Weight */}
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-ink">
                            Gross Wt / Unit (kg) <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.001"
                            value={v.grossWeightPerUnit}
                            onChange={(e) => updateVariantField(idx, "grossWeightPerUnit", e.target.value)}
                            placeholder="e.g. 0.300"
                            className="h-8 w-full rounded-control border border-border px-2.5 text-xs text-ink outline-none focus:border-accent"
                            required
                          />
                        </div>

                        {/* Variant-Specific Image Field */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-semibold text-ink">
                              Variant Image
                            </label>
                            {(v.image || v.pendingImageFile) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVariants((prev) => {
                                    const copy = [...prev];
                                    if (copy[idx].imagePreviewUrl) {
                                      URL.revokeObjectURL(copy[idx].imagePreviewUrl!);
                                      previewUrlsRef.current.delete(copy[idx].imagePreviewUrl!);
                                    }
                                    copy[idx] = { ...copy[idx], image: undefined, pendingImageFile: undefined, imagePreviewUrl: undefined, removeImage: true };
                                    return copy;
                                  });
                                }}
                                className="text-[10px] text-red-500 hover:text-red-700 transition-colors"
                                title="Remove variant image"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-control border border-border bg-surface-muted flex items-center justify-center text-muted">
                              {uploadingVariantIdx === idx ? (
                                <Loader2 size={14} className="animate-spin text-accent" />
                              ) : v.imagePreviewUrl ? (
                                  <img src={v.imagePreviewUrl} alt={`Variant ${idx + 1}`} className="h-full w-full object-cover" />
                                ) : (
                                  <SafeProductImage
                                    src={v.image?.secure_url}
                                    alt={`Variant ${idx + 1}`}
                                    width={32}
                                    height={32}
                                    placeholderIconSize={14}
                                  />
                                )}
                            </div>
                            <label className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-control border border-border bg-white px-2 text-[11px] font-medium text-ink hover:bg-page cursor-pointer transition-colors whitespace-nowrap">
                              <Upload size={12} />
                              <span>{v.image || v.pendingImageFile ? "Change" : "Upload"}</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => handleImageFileChange(e, idx)}
                                disabled={uploadingVariantIdx === idx}
                              />
                            </label>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* + Add Variant button only shown when creating a new product (removed in Edit Variant / Edit Product) */}
                {!isEditing && !selectedVariantId && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={addVariantRow}
                      className="inline-flex items-center justify-center gap-1.5 rounded-control bg-surface-muted px-3.5 py-2 text-xs font-semibold text-primary hover:bg-slate-200 transition-colors min-h-[36px] w-full sm:w-auto"
                    >
                      <Plus size={14} />
                      <span>Add Variant</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer Actions - Pinned at bottom */}
          <div className="shrink-0 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 border-t border-border bg-surface px-4 sm:px-6 py-3 sm:py-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="w-full sm:w-auto inline-flex items-center justify-center rounded-control border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-page transition-colors disabled:opacity-50 min-h-[36px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-control bg-primary px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors disabled:opacity-50 min-h-[36px]"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              <span>
                {saving
                  ? "Saving..."
                  : selectedVariantId
                    ? "Update Variant"
                    : isEditing
                      ? "Update Product"
                      : "Create Product"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </AdminModalBackdrop>
  );
}
