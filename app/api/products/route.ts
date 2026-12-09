import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { getPaginatedProductGroups, invalidateProductCountsCache } from "@/lib/products-server";
import { computeUpdatedFilterFacets, invalidateCatalogFiltersCache, type CatalogFiltersData } from "@/lib/catalog-filters-server";
import { invalidateDashboardCache } from "@/lib/dashboard-cache";
import { invalidateInventorySummaryCache } from "@/lib/inventory-cache";
import { productGroupPayloadSchema } from "@/lib/validation";
import { deleteProductImage, uploadProductImageFile } from "@/lib/cloudinary";
import { removeUndefinedFields, sanitizeVariantForFirestore } from "@/lib/firestore-sanitize";
import { inventoryStatusDelta, inventoryStockStatusValues } from "@/lib/inventory-summary";
import { buildSearchPrefixes } from "@/lib/search-prefixes";

export const dynamic = "force-dynamic";

async function readProductSubmission(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    return { metadata: await request.json(), productImage: null as Blob | null, variantImages: new Map<number, Blob>() };
  }

  const formData = await request.formData();
  const metadataValue = formData.get("metadata");
  if (typeof metadataValue !== "string") throw new Error("Product metadata is required.");
  let metadata: unknown;
  try {
    metadata = JSON.parse(metadataValue);
  } catch {
    throw new Error("Invalid product metadata.");
  }

  const variantImages = new Map<number, Blob>();
  for (const [key, value] of formData.entries()) {
    const match = /^variantImage_(\d+)$/.exec(key);
    if (match && value instanceof Blob) variantImages.set(Number(match[1]), value);
  }
  const productImage = formData.get("productImage");
  return { metadata, productImage: productImage instanceof Blob ? productImage : null, variantImages };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);

    const search = searchParams.get("search") || "";
    const finish = searchParams.get("finish") || "";
    const size = searchParams.get("size") || "";
    const stockStatus = (searchParams.get("stockStatus") || "all") as "all" | "in-stock" | "low" | "out";
    const limit = Number(searchParams.get("limit") || "10");
    const cursorDocId = searchParams.get("cursor") || undefined;
    const includeCountsParam = searchParams.get("includeCounts");
    const includeCounts = includeCountsParam !== null ? includeCountsParam === "true" : undefined;

    const result = await getPaginatedProductGroups({
      search,
      finish,
      size,
      stockStatus,
      limit,
      cursorDocId,
      includeCounts,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to query product groups:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to query products catalog.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const uploadedPublicIds: string[] = [];
  try {
    // 1. Enforce authentication
    const admin = await requireAdmin(request);

    // 2. Validate request payload
    const submission = await readProductSubmission(request);
    const payload = productGroupPayloadSchema.parse(submission.metadata);
    if (submission.productImage) {
      const uploaded = await uploadProductImageFile(submission.productImage);
      uploadedPublicIds.push(uploaded.public_id);
      payload.image = uploaded;
    }
    for (const [index, file] of submission.variantImages) {
      if (!payload.variants[index]) throw new Error(`Variant image index ${index} is invalid.`);
      const uploaded = await uploadProductImageFile(file);
      uploadedPublicIds.push(uploaded.public_id);
      payload.variants[index].image = uploaded;
    }

    const db = getAdminDb();
    const productsCol = db.collection("products");
    const metaCountsRef = db.collection("metadata").doc("product_counts");
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const catalogFiltersRef = db.collection("metadata").doc("catalog_filters");

    const now = new Date();
    const docRef = payload.id ? productsCol.doc(payload.id) : productsCol.doc();

    const finishes = Array.from(new Set(payload.variants.map((v) => v.finish.trim().toLowerCase())));
    const sizes = Array.from(new Set(payload.variants.map((v) => v.size.trim().toLowerCase())));

    // Server-assigned stable variant IDs with safe sanitization (omitting undefined fields like sku)
    const preparedVariants = payload.variants.map((v, idx) =>
      sanitizeVariantForFirestore(
        {
          ...v,
          id: v.id || `${docRef.id}_var_${idx + 1}_${Date.now()}`,
          image: v.image && v.image.secure_url ? v.image : null,
          active: v.active !== false,
          currentStock: typeof v.currentStock === "number" ? v.currentStock : v.totalUnits,
        },
        `${docRef.id}_var_${idx + 1}_${Date.now()}`
      )
    );

    const totalUnits = preparedVariants.reduce((sum, v) => sum + v.totalUnits, 0);
    const combinedStock = preparedVariants.reduce((sum, v) => sum + v.currentStock, 0);

    let created = false;
    let variantDelta = preparedVariants.length;
    let groupDelta = 1;
    let netWeightDelta = preparedVariants.reduce((sum, v) => sum + v.netWeightPerUnit * v.totalUnits, 0);
    let grossWeightDelta = preparedVariants.reduce((sum, v) => sum + v.grossWeightPerUnit * v.totalUnits, 0);

    await db.runTransaction(async (transaction) => {
      const existingDoc = await transaction.get(docRef);
      const catalogFiltersSnap = await transaction.get(catalogFiltersRef);

      let prevVariants: any[] = [];
      if (existingDoc.exists) {
        created = false;
        groupDelta = 0;
        const prevData = existingDoc.data() || {};
        prevVariants = Array.isArray(prevData.variants) ? prevData.variants : [];
        variantDelta = preparedVariants.length - prevVariants.length;

        const prevNetWeight = prevVariants.reduce(
          (sum: number, v: { netWeightPerUnit?: number; totalUnits?: number }) =>
            sum + Number(v.netWeightPerUnit || 0) * Number(v.totalUnits || 0),
          0
        );
        const prevGrossWeight = prevVariants.reduce(
          (sum: number, v: { grossWeightPerUnit?: number; totalUnits?: number }) =>
            sum + Number(v.grossWeightPerUnit || 0) * Number(v.totalUnits || 0),
          0
        );
        netWeightDelta -= prevNetWeight;
        grossWeightDelta -= prevGrossWeight;
      } else {
        created = true;
      }

      // Maintain catalog_filters projection idempotently
      const updatedFilters = computeUpdatedFilterFacets(
        catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
        {
          additions: preparedVariants.map((v) => ({ finish: v.finish, size: v.size })),
          removals: prevVariants.map((v) => ({ finish: v.finish, size: v.size })),
        }
      );
      transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

      // Write product document with safe sanitization (no undefined properties permitted in Firestore)
      transaction.set(
        docRef,
        removeUndefinedFields({
          name: payload.name,
          image: payload.image || null,
          category: payload.category || null,
          variants: preparedVariants,
          variantFinishes: finishes,
          variantSizes: sizes,
          totalVariants: preparedVariants.length,
          totalUnits,
          combinedStock,
          variantStockStatuses: inventoryStockStatusValues(preparedVariants),
          updatedAt: now,
          ...(created ? { createdAt: now } : {}),
        }),
        { merge: true }
      );

      // Maintain metadata/product_counts idempotently
      transaction.set(
        metaCountsRef,
        {
          totalGroups: FieldValue.increment(groupDelta),
          totalVariants: FieldValue.increment(variantDelta),
          updatedAt: now,
        },
        { merge: true }
      );

      // Maintain metadata/dashboard_summary
      transaction.set(
        dashboardSummaryRef,
        {
          totalProducts: FieldValue.increment(groupDelta),
          availableStock: FieldValue.increment(created ? combinedStock : 0),
          netWeightTotal: FieldValue.increment(netWeightDelta),
          grossWeightTotal: FieldValue.increment(grossWeightDelta),
          ...Object.fromEntries(Object.entries(inventoryStatusDelta(prevVariants, preparedVariants)).map(([key, value]) => [key, FieldValue.increment(value)])),
          updatedAt: now,
        },
        { merge: true }
      );

      // Record activity in inventory_movements
      const activityId = `act_prod_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const activityRef = db.collection("inventory_movements").doc(activityId);
      const firstVariant = preparedVariants[0];
      const variantFinish = firstVariant?.finish?.trim() || (preparedVariants.length > 1 ? `${preparedVariants.length} finishes` : "Not available");
      const variantSize = firstVariant?.size?.trim() || (preparedVariants.length > 1 ? `${preparedVariants.length} sizes` : "Not available");

      transaction.set(activityRef, {
        movementId: activityId,
        groupId: docRef.id,
        variantId: firstVariant?.id || docRef.id,
        productName: payload.name || "Product",
        finish: variantFinish,
        size: variantSize,
        movementType: created ? "product_created" : "product_updated",
        quantity: combinedStock,
        delta: created ? combinedStock : 0,
        previousStock: created ? 0 : combinedStock,
        resultingStock: combinedStock,
        reference: created ? "Product Created" : "Product Updated",
        note: created
          ? combinedStock > 0
            ? `Created new product with ${preparedVariants.length} variant(s) (${combinedStock} units)`
            : `Created new product with ${preparedVariants.length} variant(s)`
          : `Updated product group (${preparedVariants.length} variants)`,
        searchPrefixes: buildSearchPrefixes(payload.name, variantFinish, variantSize, created ? "Product Created" : "Product Updated"),
        adminEmail: admin.email || "",
        timestamp: now,
      });
    });

    invalidateProductCountsCache();
    invalidateCatalogFiltersCache();
    invalidateDashboardCache();
    invalidateInventorySummaryCache();

    return NextResponse.json(
      {
        success: true,
        id: docRef.id,
        created,
        totalVariants: preparedVariants.length,
      },
      { status: created ? 201 : 200 }
    );
  } catch (error) {
    await Promise.all(uploadedPublicIds.map((publicId) => deleteProductImage(publicId).catch((cleanupError) => console.error("Failed to clean up uploaded image:", cleanupError))));
    console.error("Failed to save product group:", error);
    const msg = error instanceof Error ? error.message : "Unable to save product group.";
    const status = msg.includes("Authentication") || msg.includes("authorized") ? 401 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

