import { NextRequest, NextResponse } from "next/server";
import { FieldValue, DocumentReference, DocumentSnapshot } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { productGroupPayloadSchema } from "@/lib/validation";
import { invalidateProductCountsCache, invalidateProductCursorSnapshot } from "@/lib/products-server";
import { invalidateInventorySummaryCache } from "@/lib/inventory-cache";
import { invalidateDashboardCache } from "@/lib/dashboard-cache";
import { computeUpdatedFilterFacets, invalidateCatalogFiltersCache, type CatalogFiltersData } from "@/lib/catalog-filters-server";
import { removeUndefinedFields, sanitizeVariantForFirestore } from "@/lib/firestore-sanitize";
import { inventoryStatusDelta, inventoryStockStatusValues } from "@/lib/inventory-summary";
import { buildSearchPrefixes } from "@/lib/search-prefixes";
import { deleteProductImage, uploadProductImageFile } from "@/lib/cloudinary";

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
  try { metadata = JSON.parse(metadataValue); } catch { throw new Error("Invalid product metadata."); }
  const variantImages = new Map<number, Blob>();
  for (const [key, value] of formData.entries()) {
    const match = /^variantImage_(\d+)$/.exec(key);
    if (match && value instanceof Blob) variantImages.set(Number(match[1]), value);
  }
  const productImage = formData.get("productImage");
  return { metadata, productImage: productImage instanceof Blob ? productImage : null, variantImages };
}

async function readVariantSubmission(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) return { metadata: await request.json(), variantImages: new Map<number, Blob>() };
  const formData = await request.formData();
  const metadataValue = formData.get("metadata");
  if (typeof metadataValue !== "string") throw new Error("Variant metadata is required.");
  let metadata: unknown;
  try { metadata = JSON.parse(metadataValue); } catch { throw new Error("Invalid variant metadata."); }
  const variantImages = new Map<number, Blob>();
  for (const [key, value] of formData.entries()) {
    const match = /^variantImage_(\d+)$/.exec(key);
    if (match && value instanceof Blob) variantImages.set(Number(match[1]), value);
  }
  const singleImage = formData.get("variantImage");
  if (singleImage instanceof Blob) variantImages.set(0, singleImage);
  return { metadata, variantImages };
}

function imagePublicId(image: any): string | null {
  return image && typeof image.public_id === "string" && image.public_id.trim() ? image.public_id : null;
}

/**
 * Resolves the Firestore document reference for a product, handling:
 * 1. Direct document ID (e.g. embedded product group ID or flat variant doc ID)
 * 2. Variant ID matching a flat document
 * 3. Synthetic/Import groupId field match (e.g. "import-group-..." or UUIDs)
 */
async function resolveProductDoc(
  db: FirebaseFirestore.Firestore,
  productId: string,
  variantId?: string | null
): Promise<{ docRef: DocumentReference; docSnap: DocumentSnapshot } | null> {
  const productsCol = db.collection("products");

  const cleanId = productId.startsWith("parent:") ? productId.slice("parent:".length) : productId;

  // 1. Direct document lookup by ID
  let docRef = productsCol.doc(cleanId);
  let docSnap = await docRef.get();
  if (docSnap.exists) {
    return { docRef, docSnap };
  }

  // 2. If productId looks like a variant ID (${docId}_var_...), extract parent docId
  if (cleanId.includes("_var_")) {
    const parentIdCandidate = cleanId.split("_var_")[0];
    const candidateRef = productsCol.doc(parentIdCandidate);
    const candidateSnap = await candidateRef.get();
    if (candidateSnap.exists) {
      return { docRef: candidateRef, docSnap: candidateSnap };
    }
  }

  // 3. If variantId is provided, check parent extraction or flat document schema
  if (variantId && typeof variantId === "string") {
    if (variantId.includes("_var_")) {
      const parentIdCandidate = variantId.split("_var_")[0];
      const candidateRef = productsCol.doc(parentIdCandidate);
      const candidateSnap = await candidateRef.get();
      if (candidateSnap.exists) {
        return { docRef: candidateRef, docSnap: candidateSnap };
      }
    }

    const varRef = productsCol.doc(variantId);
    const varSnap = await varRef.get();
    if (varSnap.exists) {
      return { docRef: varRef, docSnap: varSnap };
    }
  }

  // 4. Query by groupId field (imported or legacy groups)
  const groupSnap = await productsCol.where("groupId", "==", cleanId).limit(1).get();
  if (!groupSnap.empty) {
    return { docRef: groupSnap.docs[0].ref, docSnap: groupSnap.docs[0] };
  }

  // 5. Query by name if cleanId starts with "name:" or title-cased fallback
  if (cleanId.startsWith("name:")) {
    const rawName = cleanId.slice("name:".length).trim();
    // 5a. Direct name query
    let nameSnap = await productsCol.where("name", "==", rawName).limit(1).get();
    if (!nameSnap.empty) {
      return { docRef: nameSnap.docs[0].ref, docSnap: nameSnap.docs[0] };
    }

    // 5b. Title-cased query fallback (e.g. "bathroom dispenser 158" -> "Bathroom Dispenser 158")
    const titleCased = rawName.replace(/\b\w/g, (c) => c.toUpperCase());
    nameSnap = await productsCol.where("name", "==", titleCased).limit(1).get();
    if (!nameSnap.empty) {
      return { docRef: nameSnap.docs[0].ref, docSnap: nameSnap.docs[0] };
    }

    // 5c. Prefix query fallback
    const prefixSnap = await productsCol
      .where("name", ">=", titleCased)
      .where("name", "<=", titleCased + "\uf8ff")
      .limit(1)
      .get();
    if (!prefixSnap.empty) {
      return { docRef: prefixSnap.docs[0].ref, docSnap: prefixSnap.docs[0] };
    }
  }

  return null;
}

/**
 * POST /api/products/[id]
 * Adds a new variant to an existing parent product document.
 * Strictly verifies that the parent document exists; never creates a new parent document.
 * Enforces uniqueness of finish + size within the parent product.
 * Preserves all existing variants, their IDs, and current stock.
 * Initializes the new variant's stock = totalUnits.
 * Atomically updates metadata counts, dashboard summary, and logs an inventory movement.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const uploadedPublicIds: string[] = [];
  try {
    const admin = await requireAdmin(request);

    const productId = params.id;
    if (!productId) {
      return NextResponse.json({ error: "Product ID is required." }, { status: 400 });
    }

    const submission = await readVariantSubmission(request);
    const body = submission.metadata as any;
    let incomingVariants: any[] = [];

    if (Array.isArray(body.variants)) {
      incomingVariants = body.variants;
    } else if (Array.isArray(body)) {
      incomingVariants = body;
    } else if (body && typeof body === "object") {
      incomingVariants = [body];
    }

    if (incomingVariants.length === 0) {
      return NextResponse.json({ error: "At least one variant is required." }, { status: 400 });
    }

    // Pre-validate all incoming variants independently
    const validatedInputs: Array<{
      finish: string;
      size: string;
      sku: string;
      totalUnits: number;
      buyingPrice: number;
      netWeightPerUnit: number;
      grossWeightPerUnit: number;
      image: any;
      active: boolean;
    }> = [];

    const batchSeenKeys = new Set<string>();

    for (let i = 0; i < incomingVariants.length; i++) {
      const v = incomingVariants[i];
      const prefix = incomingVariants.length > 1 ? `Variant #${i + 1}: ` : "";

      if (!v || typeof v !== "object") {
        return NextResponse.json({ error: `${prefix}Invalid variant data.` }, { status: 400 });
      }

      const finish = typeof v.finish === "string" ? v.finish.trim() : "";
      if (!finish) {
        return NextResponse.json({ error: `${prefix}Finish is required.` }, { status: 400 });
      }

      const size = typeof v.size === "string" ? v.size.trim() : "";
      if (!size) {
        return NextResponse.json({ error: `${prefix}Size is required.` }, { status: 400 });
      }

      const batchKey = `${finish.toLowerCase()}__${size.toLowerCase()}`;
      if (batchSeenKeys.has(batchKey)) {
        return NextResponse.json(
          {
            error: `Duplicate variant in submission: "${finish}" and "${size}". Each variant in the batch must have a unique finish and size combination.`,
          },
          { status: 400 }
        );
      }
      batchSeenKeys.add(batchKey);

      const unitsNum = Number(v.totalUnits);
      if (!Number.isInteger(unitsNum) || unitsNum < 0) {
        return NextResponse.json(
          { error: `${prefix}Total units must be a non-negative whole number.` },
          { status: 400 }
        );
      }

      const buyingPriceNum = Number(v.buyingPrice);
      if (v.buyingPrice === undefined || v.buyingPrice === "" || !Number.isFinite(buyingPriceNum) || buyingPriceNum < 0) {
        return NextResponse.json(
          { error: `${prefix}Buying Price must be a valid non-negative amount.` },
          { status: 400 }
        );
      }

      const netNum = Number(v.netWeightPerUnit);
      if (!Number.isFinite(netNum) || netNum < 0) {
        return NextResponse.json(
          { error: `${prefix}Net weight must be a non-negative number.` },
          { status: 400 }
        );
      }

      const grossNum = Number(v.grossWeightPerUnit);
      if (!Number.isFinite(grossNum) || grossNum < netNum) {
        return NextResponse.json(
          { error: `${prefix}Gross weight cannot be less than net weight.` },
          { status: 400 }
        );
      }

      validatedInputs.push({
        finish,
        size,
        sku: typeof v.sku === "string" && v.sku.trim() !== "" ? v.sku.trim() : "",
        totalUnits: unitsNum,
        buyingPrice: buyingPriceNum,
        netWeightPerUnit: netNum,
        grossWeightPerUnit: grossNum,
        image: v.image && v.image.secure_url ? v.image : null,
        active: v.active !== false,
      });
    }

    for (const [index, file] of submission.variantImages) {
      if (!validatedInputs[index]) throw new Error(`Variant image index ${index} is invalid.`);
      const uploaded = await uploadProductImageFile(file);
      uploadedPublicIds.push(uploaded.public_id);
      validatedInputs[index].image = uploaded;
    }

    const db = getAdminDb();
    const resolved = await resolveProductDoc(db, productId);
    if (!resolved) {
      return NextResponse.json({ error: "Parent product not found." }, { status: 404 });
    }

    const { docRef } = resolved;
    const metaCountsRef = db.collection("metadata").doc("product_counts");
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const catalogFiltersRef = db.collection("metadata").doc("catalog_filters");
    const now = new Date();

    let createdVariants: any[] = [];
    let updatedTotalVariants = 0;
    let updatedCombinedStock = 0;
    let updatedTotalUnits = 0;

    await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(docRef);
      const catalogFiltersSnap = await transaction.get(catalogFiltersRef);
      if (!snap.exists) {
        throw new Error("Parent product not found.");
      }

      const data = snap.data() || {};
      let prevVariants: any[] = Array.isArray(data.variants) ? data.variants : [];

      if (prevVariants.length === 0 && data.name) {
        prevVariants = [
          {
            id: docRef.id,
            finish: data.finish || "Standard",
            size: data.size || "Standard",
            sku: typeof data.sku === "string" && data.sku.trim() !== "" ? data.sku.trim() : undefined,
            totalUnits: Number(data.totalUnits || 0),
            currentStock: Number(data.currentStock !== undefined ? data.currentStock : (data.totalUnits || 0)),
            netWeightPerUnit: Number(data.netWeightPerUnit || 0),
            grossWeightPerUnit: Number(data.grossWeightPerUnit || 0),
            image: data.variantImage || null,
            active: data.active !== false,
          },
        ];
      }

      // Sanitize all existing variants
      const sanitizedPrevVariants = prevVariants.map((v: any) => sanitizeVariantForFirestore(v));

      // Check duplicate against existing variants
      for (const input of validatedInputs) {
        const duplicate = sanitizedPrevVariants.some(
          (v: any) =>
            (v.finish || "").toLowerCase().trim() === input.finish.toLowerCase() &&
            (v.size || "").toLowerCase().trim() === input.size.toLowerCase()
        );

        if (duplicate) {
          throw new Error(
            `A variant with finish "${input.finish}" and size "${input.size}" already exists for this product.`
          );
        }
      }

      // Generate created variants
      createdVariants = validatedInputs.map((input, idx) => {
        const variantId = `${docRef.id}_var_${Date.now()}_${idx + 1}_${Math.random().toString(36).slice(2, 7)}`;
        return sanitizeVariantForFirestore({
          id: variantId,
          finish: input.finish,
          size: input.size,
          sku: input.sku,
          totalUnits: input.totalUnits,
          buyingPrice: input.buyingPrice,
          currentStock: input.totalUnits,
          netWeightPerUnit: input.netWeightPerUnit,
          grossWeightPerUnit: input.grossWeightPerUnit,
          image: input.image,
          active: input.active,
          createdAt: now,
          updatedAt: now,
        });
      });

      const newVariants = [...sanitizedPrevVariants, ...createdVariants];

      const finishes = Array.from(
        new Set(newVariants.map((v: any) => (v.finish || "").trim().toLowerCase()))
      ).filter(Boolean);

      const sizes = Array.from(
        new Set(newVariants.map((v: any) => (v.size || "").trim().toLowerCase()))
      ).filter(Boolean);

      updatedTotalUnits = newVariants.reduce((sum: number, v: any) => sum + Number(v.totalUnits || 0), 0);
      updatedCombinedStock = newVariants.reduce(
        (sum: number, v: any) => sum + Number(v.currentStock !== undefined ? v.currentStock : (v.totalUnits || 0)),
        0
      );
      updatedTotalVariants = newVariants.length;

      const totalUnitsBatch = createdVariants.reduce((sum, v) => sum + v.totalUnits, 0);
      const stockDelta = totalUnitsBatch;
      const netWeightDelta = createdVariants.reduce((sum, v) => sum + v.netWeightPerUnit * v.totalUnits, 0);
      const grossWeightDelta = createdVariants.reduce((sum, v) => sum + v.grossWeightPerUnit * v.totalUnits, 0);

      transaction.set(
        docRef,
        removeUndefinedFields({
          variants: newVariants,
          variantFinishes: finishes,
          variantSizes: sizes,
          totalVariants: updatedTotalVariants,
          totalUnits: updatedTotalUnits,
          combinedStock: updatedCombinedStock,
          variantStockStatuses: inventoryStockStatusValues(newVariants),
          updatedAt: now,
        }),
        { merge: true }
      );

      transaction.set(
        metaCountsRef,
        {
          totalVariants: FieldValue.increment(createdVariants.length),
          updatedAt: now,
        },
        { merge: true }
      );

      if (stockDelta !== 0 || netWeightDelta !== 0 || grossWeightDelta !== 0) {
        transaction.set(
          dashboardSummaryRef,
          {
            availableStock: FieldValue.increment(stockDelta),
            netWeightTotal: FieldValue.increment(netWeightDelta),
            grossWeightTotal: FieldValue.increment(grossWeightDelta),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta(sanitizedPrevVariants, newVariants)).map(([key, value]) => [key, FieldValue.increment(value)])),
            updatedAt: now,
          },
          { merge: true }
        );
      }

      // Maintain catalog_filters projection idempotently
      const updatedFilters = computeUpdatedFilterFacets(
        catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
        {
          additions: createdVariants.map((v) => ({ finish: v.finish, size: v.size })),
        }
      );
      transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

      // Record inventory movements for all created variants
      for (const cv of createdVariants) {
        const activityId = `act_var_add_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const activityRef = db.collection("inventory_movements").doc(activityId);
        transaction.set(activityRef, {
          movementId: activityId,
          groupId: docRef.id,
          variantId: cv.id,
          productName: data.name || "Product",
          finish: cv.finish || "Not available",
          size: cv.size || "Not available",
          sku: cv.sku || "",
          movementType: "variant_added",
          quantity: cv.totalUnits,
          delta: cv.totalUnits,
          previousStock: 0,
          resultingStock: cv.currentStock,
          reference: "Variant Added",
          note:
            cv.totalUnits > 0
              ? `Initial stock for variant (${cv.finish} / ${cv.size})`
              : `Added variant (${cv.finish} / ${cv.size}) with 0 initial units`,
          searchPrefixes: buildSearchPrefixes(data.name, cv.finish, cv.size, "Variant Added"),
          adminEmail: admin.email || "",
          timestamp: now,
        });
      }
    });

    invalidateProductCountsCache();
    invalidateProductCursorSnapshot(docRef.id);
    invalidateInventorySummaryCache();
    invalidateDashboardCache();
    invalidateCatalogFiltersCache();

    return NextResponse.json(
      {
        success: true,
        variant: createdVariants[0],
        variants: createdVariants,
        count: createdVariants.length,
        groupId: docRef.id,
        totalVariants: updatedTotalVariants,
        combinedStock: updatedCombinedStock,
        totalUnits: updatedTotalUnits,
        message:
          createdVariants.length === 1
            ? `Variant "${createdVariants[0].finish} / ${createdVariants[0].size}" added successfully.`
            : `${createdVariants.length} variants added successfully.`,
      },
      { status: 201 }
    );
  } catch (error) {
    await Promise.all(uploadedPublicIds.map((publicId) => deleteProductImage(publicId).catch((cleanupError) => console.error("Failed to clean up uploaded image:", cleanupError))));
    console.error("Failed to add variant to product:", error);
    const msg = error instanceof Error ? error.message : "Unable to add variant.";
    const status =
      msg.includes("Authentication") || msg.includes("authorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : msg.includes("already exists")
            ? 409
            : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * PUT /api/products/[id]
 * Updates an existing product group document and its variants.
 * Strictly verifies that the document exists; never creates a new document.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const uploadedPublicIds: string[] = [];
  const oldImageIdsToDelete: string[] = [];
  try {
    const admin = await requireAdmin(request);

    const productId = params.id;
    if (!productId) {
      return NextResponse.json({ error: "Product ID is required." }, { status: 400 });
    }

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
    const resolved = await resolveProductDoc(db, productId);
    if (!resolved) {
      return NextResponse.json({ error: "Product group not found for update." }, { status: 404 });
    }

    const { docRef } = resolved;
    const metaCountsRef = db.collection("metadata").doc("product_counts");
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const catalogFiltersRef = db.collection("metadata").doc("catalog_filters");
    const now = new Date();

    const finishes = Array.from(new Set(payload.variants.map((v) => v.finish.trim().toLowerCase())));
    const sizes = Array.from(new Set(payload.variants.map((v) => v.size.trim().toLowerCase())));

    let variantDelta = 0;
    let stockDelta = 0;
    let previousCombinedStock = 0;
    let netWeightDelta = 0;
    let grossWeightDelta = 0;
    let preparedVariants: any[] = [];

    await db.runTransaction(async (transaction) => {
      const existingDoc = await transaction.get(docRef);
      const catalogFiltersSnap = await transaction.get(catalogFiltersRef);
      if (!existingDoc.exists) {
        throw new Error("Product group not found for update.");
      }

      const prevData = existingDoc.data() || {};
      const oldProductImageId = imagePublicId(prevData.image);
      const newProductImageId = imagePublicId(payload.image);
      if (oldProductImageId && oldProductImageId !== newProductImageId) oldImageIdsToDelete.push(oldProductImageId);
      const prevVariants =
        Array.isArray(prevData.variants) && prevData.variants.length > 0
          ? prevData.variants
          : prevData.finish || prevData.size
            ? [{ ...prevData, id: docRef.id }]
            : [];
      previousCombinedStock = prevVariants.reduce(
        (sum: number, v: any) => sum + Number(v.currentStock ?? v.totalUnits ?? 0),
        0
      );

      // Create a map of existing variants to preserve their stable IDs and currentStock
      const existingVariantMap = new Map<string, any>();
      prevVariants.forEach((v: any) => {
        if (v.id) existingVariantMap.set(v.id, v);
      });

      preparedVariants = payload.variants.map((v, idx) => {
        const existing = v.id ? existingVariantMap.get(v.id) : undefined;
        const oldVariantImageId = imagePublicId(existing?.image);
        const newVariantImageId = imagePublicId(v.image);
        if (oldVariantImageId && oldVariantImageId !== newVariantImageId) oldImageIdsToDelete.push(oldVariantImageId);
        const skuVal =
          typeof v.sku === "string" && v.sku.trim() !== ""
            ? v.sku.trim()
            : existing && typeof existing.sku === "string" && existing.sku.trim() !== ""
              ? existing.sku.trim()
              : undefined;

        return sanitizeVariantForFirestore(
          {
            ...v,
            id: v.id || `${docRef.id}_var_${idx + 1}_${Date.now()}`,
            sku: skuVal,
            image: v.image && v.image.secure_url ? v.image : null,
            active: v.active !== false,
            currentStock:
              typeof v.currentStock === "number"
                ? v.currentStock
                : existing
                  ? Math.max(
                      0,
                      Number(existing.currentStock ?? existing.totalUnits ?? 0) +
                        (v.totalUnits - Number(existing.totalUnits ?? 0))
                    )
                  : v.totalUnits,
          },
          `${docRef.id}_var_${idx + 1}_${Date.now()}`
        );
      });

      const retainedVariantIds = new Set(preparedVariants.map((variant) => variant.id));
      prevVariants.forEach((variant: any) => {
        if (!retainedVariantIds.has(variant.id)) {
          const removedImageId = imagePublicId(variant.image);
          if (removedImageId) oldImageIdsToDelete.push(removedImageId);
        }
      });

      const totalUnits = preparedVariants.reduce((sum, v) => sum + v.totalUnits, 0);
      const combinedStock = preparedVariants.reduce((sum, v) => sum + v.currentStock, 0);
      stockDelta = combinedStock - previousCombinedStock;

      variantDelta = preparedVariants.length - prevVariants.length;

      const newNetWeight = preparedVariants.reduce((sum, v) => sum + v.netWeightPerUnit * v.totalUnits, 0);
      const newGrossWeight = preparedVariants.reduce((sum, v) => sum + v.grossWeightPerUnit * v.totalUnits, 0);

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

      netWeightDelta = newNetWeight - prevNetWeight;
      grossWeightDelta = newGrossWeight - prevGrossWeight;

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
          updatedAt: now,
        }),
        { merge: true }
      );

      if (variantDelta !== 0) {
        transaction.set(
          metaCountsRef,
          {
            totalVariants: FieldValue.increment(variantDelta),
            updatedAt: now,
          },
          { merge: true }
        );
      }

      if (stockDelta !== 0 || netWeightDelta !== 0 || grossWeightDelta !== 0) {
        transaction.set(
          dashboardSummaryRef,
          {
            availableStock: FieldValue.increment(stockDelta),
            netWeightTotal: FieldValue.increment(netWeightDelta),
            grossWeightTotal: FieldValue.increment(grossWeightDelta),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta(prevVariants, preparedVariants)).map(([key, value]) => [key, FieldValue.increment(value)])),
            updatedAt: now,
          },
          { merge: true }
        );
      }

      // Maintain catalog_filters projection idempotently
      const updatedFilters = computeUpdatedFilterFacets(
        catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
        {
          additions: preparedVariants.map((v) => ({ finish: v.finish, size: v.size })),
          removals: prevVariants.map((v: any) => ({ finish: v.finish, size: v.size })),
        }
      );
      transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

      // Record activity in inventory_movements
      const activityId = `act_put_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const activityRef = db.collection("inventory_movements").doc(activityId);
      transaction.set(activityRef, {
        movementId: activityId,
        groupId: docRef.id,
        variantId: preparedVariants[0]?.id || docRef.id,
        productName: payload.name || "Product",
        finish: preparedVariants[0]?.finish || (preparedVariants.length > 1 ? `${preparedVariants.length} finishes` : "Not available"),
        size: preparedVariants[0]?.size || (preparedVariants.length > 1 ? `${preparedVariants.length} sizes` : "Not available"),
        movementType: "product_updated",
        quantity: Math.abs(stockDelta),
        delta: stockDelta,
        previousStock: previousCombinedStock,
        resultingStock: combinedStock,
        reference: "Product Updated",
        note: `Updated product group (${preparedVariants.length} variants)`,
        searchPrefixes: buildSearchPrefixes(
          payload.name,
          preparedVariants[0]?.finish || "",
          preparedVariants[0]?.size || "",
          "Product Updated"
        ),
        adminEmail: admin.email || "",
        timestamp: now,
      });
    });

    invalidateProductCountsCache();
    invalidateProductCursorSnapshot(docRef.id);
    invalidateInventorySummaryCache();
    await Promise.all(Array.from(new Set(oldImageIdsToDelete)).map((publicId) => deleteProductImage(publicId).catch((cleanupError) => console.error("Failed to delete replaced image:", cleanupError))));
    invalidateDashboardCache();
    invalidateCatalogFiltersCache();

    return NextResponse.json({
      success: true,
      id: docRef.id,
      updated: true,
      totalVariants: preparedVariants.length,
          variantStockStatuses: inventoryStockStatusValues(preparedVariants),
      totalUnits: preparedVariants.reduce((sum, v) => sum + v.totalUnits, 0),
      combinedStock: preparedVariants.reduce((sum, v) => sum + v.currentStock, 0),
    });
  } catch (error) {
    await Promise.all(uploadedPublicIds.map((publicId) => deleteProductImage(publicId).catch((cleanupError) => console.error("Failed to clean up uploaded image:", cleanupError))));
    console.error("Failed to update product group:", error);
    const msg = error instanceof Error ? error.message : "Unable to update product group.";
    const status =
      msg.includes("Authentication") || msg.includes("authorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * PATCH /api/products/[id]
 * Updates ONLY the specified variant.
 * Supports both:
 * 1. Embedded variants array documents
 * 2. Flat single-document variant records (imported/legacy)
 * Preserves all sibling variants, parent fields, and image metadata.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const uploadedPublicIds: string[] = [];
  let oldImageIdToDelete: string | null = null;
  try {
    const admin = await requireAdmin(request);

    const productId = params.id;
    if (!productId) {
      return NextResponse.json({ error: "Product ID is required." }, { status: 400 });
    }

    const submission = await readVariantSubmission(request);
    const body = submission.metadata as any;
    const { variantId, finish, size, sku, totalUnits, buyingPrice, netWeightPerUnit, grossWeightPerUnit, image, active } = body;
    let resolvedImage = image;
    const pendingImage = submission.variantImages.get(0);
    if (pendingImage) {
      const uploaded = await uploadProductImageFile(pendingImage);
      uploadedPublicIds.push(uploaded.public_id);
      resolvedImage = uploaded;
    }

    if (!variantId || typeof variantId !== "string") {
      return NextResponse.json({ error: "Variant ID is required." }, { status: 400 });
    }

    if (!finish || typeof finish !== "string" || !finish.trim()) {
      return NextResponse.json({ error: "Finish is required." }, { status: 400 });
    }

    if (!size || typeof size !== "string" || !size.trim()) {
      return NextResponse.json({ error: "Size is required." }, { status: 400 });
    }

    const unitsNum = Number(totalUnits);
    if (!Number.isInteger(unitsNum) || unitsNum < 0) {
      return NextResponse.json({ error: "Total units must be a non-negative whole number." }, { status: 400 });
    }

    let buyingPriceNum: number | undefined;
    if (buyingPrice !== undefined && buyingPrice !== "") {
      const parsedBuyingPrice = Number(buyingPrice);
      if (!Number.isFinite(parsedBuyingPrice) || parsedBuyingPrice < 0) {
        return NextResponse.json({ error: "Buying Price must be a valid non-negative amount." }, { status: 400 });
      }
      buyingPriceNum = parsedBuyingPrice;
    }

    const netNum = Number(netWeightPerUnit);
    if (!Number.isFinite(netNum) || netNum < 0) {
      return NextResponse.json({ error: "Net weight must be a non-negative number." }, { status: 400 });
    }

    const grossNum = Number(grossWeightPerUnit);
    if (!Number.isFinite(grossNum) || grossNum < netNum) {
      return NextResponse.json({ error: "Gross weight cannot be less than net weight." }, { status: 400 });
    }

    const db = getAdminDb();
    const resolved = await resolveProductDoc(db, productId, variantId);
    if (!resolved) {
      return NextResponse.json({ error: "Product group not found for update." }, { status: 404 });
    }

    const { docRef } = resolved;
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const catalogFiltersRef = db.collection("metadata").doc("catalog_filters");
    const now = new Date();

    let updatedVariant: any = null;
    let updatedCombinedStock = 0;
    let updatedTotalUnits = 0;

    await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(docRef);
      const catalogFiltersSnap = await transaction.get(catalogFiltersRef);
      if (!snap.exists) {
        throw new Error("Product group not found for update.");
      }

      const data = snap.data() || {};
      const variants = Array.isArray(data.variants) ? data.variants : [];
      let oldStock = 0;
      let newStock = 0;
      let stockDelta = 0;

      // Check if this document has an embedded variants array
      if (variants.length > 0) {
        const targetIdx = variants.findIndex((v: any) => v.id === variantId);
        if (targetIdx === -1) {
          throw new Error("Target variant not found in product group.");
        }

        // Check duplicate finish + size with OTHER variants in the same group
        const duplicateOther = variants.some(
          (v: any, idx: number) =>
            idx !== targetIdx &&
            v.finish?.toLowerCase().trim() === finish.toLowerCase().trim() &&
            v.size?.toLowerCase().trim() === size.toLowerCase().trim()
        );

        if (duplicateOther) {
          throw new Error(`Another variant with finish "${finish}" and size "${size}" already exists in this product.`);
        }

        const oldVariant = variants[targetIdx];
        const oldUnits = Number(oldVariant.totalUnits ?? 0);
        oldStock = Number(oldVariant.currentStock ?? oldUnits);
        const unitsDiff = unitsNum - oldUnits;
        newStock = Math.max(0, oldStock + unitsDiff);

        const oldNetTotal = Number(oldVariant.netWeightPerUnit ?? 0) * oldUnits;
        const oldGrossTotal = Number(oldVariant.grossWeightPerUnit ?? 0) * oldUnits;
        const newNetTotal = netNum * unitsNum;
        const newGrossTotal = grossNum * unitsNum;

        const netWeightDelta = newNetTotal - oldNetTotal;
        const grossWeightDelta = newGrossTotal - oldGrossTotal;
        stockDelta = newStock - oldStock;

        const skuVal =
          typeof sku === "string" && sku.trim() !== ""
            ? sku.trim()
            : typeof oldVariant.sku === "string" && oldVariant.sku.trim() !== ""
              ? oldVariant.sku.trim()
              : undefined;
        const previousImageId = imagePublicId(oldVariant.image);
        const nextImageId = imagePublicId(resolvedImage);
        if (previousImageId && previousImageId !== nextImageId) oldImageIdToDelete = previousImageId;

        updatedVariant = sanitizeVariantForFirestore({
          ...oldVariant,
          finish: finish.trim(),
          size: size.trim(),
          sku: skuVal,
          totalUnits: unitsNum,
          currentStock: newStock,
          ...(buyingPriceNum !== undefined ? { buyingPrice: buyingPriceNum } : {}),
          netWeightPerUnit: netNum,
          grossWeightPerUnit: grossNum,
          image: resolvedImage !== undefined ? resolvedImage : oldVariant.image,
          active: active !== undefined ? Boolean(active) : oldVariant.active !== false,
        });

        const newVariants = variants.map((v: any, idx: number) =>
          idx === targetIdx ? updatedVariant : sanitizeVariantForFirestore(v)
        );

        const finishes = Array.from(new Set(newVariants.map((v: any) => String(v.finish || "").toLowerCase().trim())));
        const sizes = Array.from(new Set(newVariants.map((v: any) => String(v.size || "").toLowerCase().trim())));
        const totalUnitsSum = newVariants.reduce((sum: number, v: any) => sum + Number(v.totalUnits || 0), 0);
        const combinedStock = newVariants.reduce((sum: number, v: any) => sum + Number(v.currentStock || 0), 0);
        updatedCombinedStock = combinedStock;
        updatedTotalUnits = totalUnitsSum;

        const updatedFilters = computeUpdatedFilterFacets(
          catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
          {
            additions: [{ finish: updatedVariant.finish, size: updatedVariant.size }],
            removals: [{ finish: oldVariant.finish, size: oldVariant.size }],
          }
        );
        transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

        transaction.set(
          docRef,
          removeUndefinedFields({
            variants: newVariants,
            variantFinishes: finishes,
            variantSizes: sizes,
            totalUnits: totalUnitsSum,
            variantStockStatuses: inventoryStockStatusValues(newVariants),
            combinedStock,
            updatedAt: now,
          }),
          { merge: true }
        );

        if (netWeightDelta !== 0 || grossWeightDelta !== 0 || stockDelta !== 0) {
          transaction.set(
            dashboardSummaryRef,
            {
              availableStock: FieldValue.increment(stockDelta),
              netWeightTotal: FieldValue.increment(netWeightDelta),
              grossWeightTotal: FieldValue.increment(grossWeightDelta),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta([oldVariant], [updatedVariant])).map(([key, value]) => [key, FieldValue.increment(value)])),
              updatedAt: now,
            },
            { merge: true }
          );
        }
      } else {
        // Flat document variant schema (where docRef IS the variant document)
        const oldUnits = Number(data.totalUnits ?? 0);
        oldStock = Number(data.currentStock ?? oldUnits);
        const unitsDiff = unitsNum - oldUnits;
        newStock = Math.max(0, oldStock + unitsDiff);

        const oldNetTotal = Number(data.netWeightPerUnit ?? 0) * oldUnits;
        const oldGrossTotal = Number(data.grossWeightPerUnit ?? 0) * oldUnits;
        const newNetTotal = netNum * unitsNum;
        const newGrossTotal = grossNum * unitsNum;

        const netWeightDelta = newNetTotal - oldNetTotal;
        const grossWeightDelta = newGrossTotal - oldGrossTotal;
        stockDelta = newStock - oldStock;

        const legacySku =
          typeof sku === "string" && sku.trim() !== ""
            ? sku.trim()
            : typeof data.sku === "string" && data.sku.trim() !== ""
              ? data.sku.trim()
              : undefined;

        const legacyVariant = sanitizeVariantForFirestore({
          id: docRef.id,
          finish: finish.trim(),
          size: size.trim(),
          sku: legacySku,
          totalUnits: unitsNum,
          currentStock: newStock,
          buyingPrice: buyingPriceNum !== undefined ? buyingPriceNum : data.buyingPrice,
          netWeightPerUnit: netNum,
          grossWeightPerUnit: grossNum,
          image: resolvedImage !== undefined ? resolvedImage : (data.variantImage || null),
          active: active !== undefined ? Boolean(active) : (data.active !== false),
        });
        const previousImageId = imagePublicId(data.variantImage || data.image);
        const nextImageId = imagePublicId(resolvedImage);
        if (previousImageId && previousImageId !== nextImageId) oldImageIdToDelete = previousImageId;
        updatedCombinedStock = newStock;
        updatedTotalUnits = unitsNum;

        const updatedFilters = computeUpdatedFilterFacets(
          catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
          {
            additions: [{ finish: legacyVariant.finish, size: legacyVariant.size }],
            removals: [{ finish: data.finish, size: data.size }],
          }
        );
        transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

        const updateData: Record<string, any> = removeUndefinedFields({
          finish: finish.trim(),
          size: size.trim(),
          totalUnits: unitsNum,
          currentStock: newStock,
          netWeightPerUnit: netNum,
          grossWeightPerUnit: grossNum,
          variants: [legacyVariant],
          variantFinishes: [finish.trim().toLowerCase()],
          variantSizes: [size.trim().toLowerCase()],
          updatedAt: now,
          ...(legacySku ? { sku: legacySku } : {}),
          ...(buyingPriceNum !== undefined ? { buyingPrice: buyingPriceNum } : {}),
          ...(resolvedImage !== undefined ? { variantImage: resolvedImage } : {}),
          ...(active !== undefined ? { active: Boolean(active) } : {}),
        });

        transaction.set(docRef, updateData, { merge: true });

        if (netWeightDelta !== 0 || grossWeightDelta !== 0 || stockDelta !== 0) {
          transaction.set(
            dashboardSummaryRef,
            {
              availableStock: FieldValue.increment(stockDelta),
              netWeightTotal: FieldValue.increment(netWeightDelta),
              grossWeightTotal: FieldValue.increment(grossWeightDelta),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta([data], [legacyVariant])).map(([key, value]) => [key, FieldValue.increment(value)])),
              updatedAt: now,
            },
            { merge: true }
          );
        }

        updatedVariant = {
          id: docRef.id,
          name: data.name || "",
          ...data,
          ...updateData,
        };
      }

      // Record activity in inventory_movements
      const activityId = `act_patch_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const activityRef = db.collection("inventory_movements").doc(activityId);
      transaction.set(activityRef, {
        movementId: activityId,
        groupId: docRef.id,
        variantId,
        productName: data.name || updatedVariant.name || "Product",
        finish: updatedVariant.finish || "Not available",
        size: updatedVariant.size || "Not available",
        sku: updatedVariant.sku || "",
        movementType: "product_updated",
        quantity: updatedVariant.currentStock ?? updatedVariant.totalUnits ?? 0,
        delta: stockDelta,
        previousStock: oldStock,
        resultingStock: newStock,
        reference: "Variant Updated",
        note: `Updated variant (${updatedVariant.finish || "Not available"} / ${updatedVariant.size || "Not available"})`,
        searchPrefixes: buildSearchPrefixes(data.name || updatedVariant.name, updatedVariant.finish, updatedVariant.size, "Variant Updated"),
        adminEmail: admin.email || "",
        timestamp: now,
      });
    });

    invalidateProductCountsCache();
    invalidateProductCursorSnapshot(docRef.id);
    invalidateInventorySummaryCache();
    invalidateDashboardCache();
    invalidateCatalogFiltersCache();
    if (oldImageIdToDelete) await deleteProductImage(oldImageIdToDelete).catch((cleanupError) => console.error("Failed to delete replaced image:", cleanupError));

    return NextResponse.json({
      success: true,
      variant: updatedVariant,
      totalUnits: updatedTotalUnits,
      combinedStock: updatedCombinedStock,
      message: `Variant "${updatedVariant.finish} / ${updatedVariant.size}" updated successfully.`,
    });
  } catch (error) {
    await Promise.all(uploadedPublicIds.map((publicId) => deleteProductImage(publicId).catch((cleanupError) => console.error("Failed to clean up uploaded image:", cleanupError))));
    console.error("Failed to update product variant:", error);
    const msg = error instanceof Error ? error.message : "Unable to update variant.";
    const status =
      msg.includes("Authentication") || msg.includes("authorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : msg.includes("already exists")
            ? 409
            : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * DELETE /api/products/[id]
 * Optional query parameter: ?variantId=<variantId>
 *
 * If ?variantId is provided:
 *   - Deletes ONLY the specified variant.
 *   - Supports embedded variants array documents as well as flat variant documents.
 *   - Preserves all sibling variants.
 *   - Recomputes totals, variantFinishes, variantSizes.
 *   - If the deleted variant was the last variant in the group, rejects deletion with a clear policy
 *     error explaining that deleting the entire group requires deleting the parent product.
 *
 * If ?variantId is omitted:
 *   - Deletes the parent product group (or all flat documents associated with the group).
 *   - Atomically decrements metadata/product_counts and metadata/dashboard_summary.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const admin = await requireAdmin(request);

    const productId = params.id;
    if (!productId) {
      return NextResponse.json({ error: "Product ID is required." }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const variantId = searchParams.get("variantId");

    const db = getAdminDb();
    const resolved = await resolveProductDoc(db, productId, variantId);
    if (!resolved) {
      return NextResponse.json({ error: "Product group not found." }, { status: 404 });
    }

    const { docRef } = resolved;
    const metaCountsRef = db.collection("metadata").doc("product_counts");
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const catalogFiltersRef = db.collection("metadata").doc("catalog_filters");
    const now = new Date();

    let deletedVariantInfo: { finish: string; size: string } | null = null;
    let groupDeleted = false;
    let stockRemoved = 0;
    let updatedVariantCount = 0;
    let updatedCombinedStock = 0;
    let updatedTotalUnits = 0;

    if (variantId) {
      // --- Variant-level Delete ---
      await db.runTransaction(async (transaction) => {
        const snap = await transaction.get(docRef);
        const catalogFiltersSnap = await transaction.get(catalogFiltersRef);
        if (!snap.exists) {
          throw new Error("Product group not found.");
        }

        const data = snap.data() || {};
        const variants = Array.isArray(data.variants) ? data.variants : [];

        if (variants.length > 0) {
          // Schema A: Embedded variants array
          const targetIndex = variants.findIndex((v: { id?: string }) => v.id === variantId);
          if (targetIndex === -1) {
            throw new Error("The specified variant does not exist in this product group.");
          }

          const removedVariant = variants[targetIndex];
          deletedVariantInfo = {
            finish: removedVariant.finish || "",
            size: removedVariant.size || "",
          };

          const totalUnits = Number(removedVariant.totalUnits || 0);
          stockRemoved = Number(removedVariant.currentStock || totalUnits);
          const netWeightRemoved = Number(removedVariant.netWeightPerUnit || 0) * totalUnits;
          const grossWeightRemoved = Number(removedVariant.grossWeightPerUnit || 0) * totalUnits;

          // If this variant is the only/last remaining variant, delete the parent product group
          if (variants.length <= 1) {
            groupDeleted = true;
            transaction.delete(docRef);

            transaction.set(
              metaCountsRef,
              {
                totalGroups: FieldValue.increment(-1),
                totalVariants: FieldValue.increment(-1),
                updatedAt: now,
              },
              { merge: true }
            );

            transaction.set(
              dashboardSummaryRef,
              {
                totalProducts: FieldValue.increment(-1),
                availableStock: FieldValue.increment(-stockRemoved),
                netWeightTotal: FieldValue.increment(-netWeightRemoved),
                grossWeightTotal: FieldValue.increment(-grossWeightRemoved),
                ...Object.fromEntries(Object.entries(inventoryStatusDelta([removedVariant], [])).map(([key, value]) => [key, FieldValue.increment(value)])),
                updatedAt: now,
              },
              { merge: true }
            );
          } else {
            // Otherwise, keep sibling variants and update group document
            const remainingVariants = variants.filter((_, idx) => idx !== targetIndex);

            const newFinishes = Array.from(
              new Set(remainingVariants.map((v: { finish?: string }) => (v.finish || "").trim().toLowerCase()))
            ).filter(Boolean);

            const newSizes = Array.from(
              new Set(remainingVariants.map((v: { size?: string }) => (v.size || "").trim().toLowerCase()))
            ).filter(Boolean);

            const newTotalUnits = remainingVariants.reduce(
              (sum: number, v: { totalUnits?: number }) => sum + Number(v.totalUnits || 0),
              0
            );
            const newCombinedStock = remainingVariants.reduce(
              (sum: number, v: { currentStock?: number }) => sum + Number(v.currentStock || 0),
              0
            );

            updatedVariantCount = remainingVariants.length;
            updatedCombinedStock = newCombinedStock;
            updatedTotalUnits = newTotalUnits;

            const sanitizedRemaining = remainingVariants.map((v: any) => sanitizeVariantForFirestore(v));

            transaction.set(
              docRef,
              removeUndefinedFields({
                variants: sanitizedRemaining,
                variantFinishes: newFinishes,
                variantSizes: newSizes,
                totalVariants: sanitizedRemaining.length,
                totalUnits: newTotalUnits,
                combinedStock: newCombinedStock,
                variantStockStatuses: inventoryStockStatusValues(sanitizedRemaining),
                updatedAt: now,
              }),
              { merge: true }
            );

            transaction.set(
              metaCountsRef,
              {
                totalVariants: FieldValue.increment(-1),
                updatedAt: now,
              },
              { merge: true }
            );

            transaction.set(
              dashboardSummaryRef,
              {
                availableStock: FieldValue.increment(-stockRemoved),
                netWeightTotal: FieldValue.increment(-netWeightRemoved),
                grossWeightTotal: FieldValue.increment(-grossWeightRemoved),
                ...Object.fromEntries(Object.entries(inventoryStatusDelta([removedVariant], [])).map(([key, value]) => [key, FieldValue.increment(value)])),
                updatedAt: now,
              },
              { merge: true }
            );
          }
        } else {
          // Schema B: Flat document variant
          // Check whether there are sibling variants with the same groupId or name
          const groupName = data.name;
          const targetGroupId = data.groupId;

          let siblingQuery: FirebaseFirestore.Query = db.collection("products");
          if (targetGroupId) {
            siblingQuery = siblingQuery.where("groupId", "==", targetGroupId);
          } else if (groupName) {
            siblingQuery = siblingQuery.where("name", "==", groupName);
          }

          const siblingSnap = await siblingQuery.get();
          const isLastVariant = siblingSnap.size <= 1;

          deletedVariantInfo = {
            finish: data.finish || "",
            size: data.size || "",
          };

          const totalUnits = Number(data.totalUnits || 0);
          const stockRemoved = Number(data.currentStock || totalUnits);
          const netWeightRemoved = Number(data.netWeightPerUnit || 0) * totalUnits;
          const grossWeightRemoved = Number(data.grossWeightPerUnit || 0) * totalUnits;

          transaction.delete(docRef);

          if (isLastVariant) {
            groupDeleted = true;
            transaction.set(
              metaCountsRef,
              {
                totalGroups: FieldValue.increment(-1),
                totalVariants: FieldValue.increment(-1),
                updatedAt: now,
              },
              { merge: true }
            );

            transaction.set(
              dashboardSummaryRef,
              {
                totalProducts: FieldValue.increment(-1),
                availableStock: FieldValue.increment(-stockRemoved),
                netWeightTotal: FieldValue.increment(-netWeightRemoved),
                grossWeightTotal: FieldValue.increment(-grossWeightRemoved),
                ...Object.fromEntries(Object.entries(inventoryStatusDelta([data], [])).map(([key, value]) => [key, FieldValue.increment(value)])),
                updatedAt: now,
              },
              { merge: true }
            );
          } else {
            transaction.set(
              metaCountsRef,
              {
                totalVariants: FieldValue.increment(-1),
                updatedAt: now,
              },
              { merge: true }
            );

            transaction.set(
              dashboardSummaryRef,
              {
                availableStock: FieldValue.increment(-stockRemoved),
                netWeightTotal: FieldValue.increment(-netWeightRemoved),
                grossWeightTotal: FieldValue.increment(-grossWeightRemoved),
                ...Object.fromEntries(Object.entries(inventoryStatusDelta([data], [])).map(([key, value]) => [key, FieldValue.increment(value)])),
                updatedAt: now,
              },
              { merge: true }
            );
          }
        }

        // Maintain catalog_filters projection idempotently
        if (deletedVariantInfo) {
          const updatedFilters = computeUpdatedFilterFacets(
            catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
            {
              removals: [deletedVariantInfo],
            }
          );
          transaction.set(catalogFiltersRef, updatedFilters, { merge: true });
        }

        // Record activity in inventory_movements
        const activityId = `act_del_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const activityRef = db.collection("inventory_movements").doc(activityId);
        transaction.set(activityRef, {
          movementId: activityId,
          groupId: docRef.id,
          variantId,
          productName: data.name || "Product",
          finish: deletedVariantInfo?.finish || "Not available",
          size: deletedVariantInfo?.size || "Not available",
          sku: "",
          movementType: groupDeleted ? "product_deleted" : "variant_deleted",
          quantity: stockRemoved,
          delta: -stockRemoved,
          previousStock: stockRemoved,
          resultingStock: 0,
          reference: groupDeleted ? "Product Deleted" : "Variant Deleted",
          note: groupDeleted
            ? `Deleted product group "${data.name || "Product"}" (${stockRemoved} units retired)`
            : `Deleted variant (${deletedVariantInfo?.finish || "Not available"} / ${deletedVariantInfo?.size || "Not available"}) (${stockRemoved} units retired)`,
          searchPrefixes: buildSearchPrefixes(data.name, deletedVariantInfo?.finish, deletedVariantInfo?.size, groupDeleted ? "Product Deleted" : "Variant Deleted"),
          adminEmail: admin.email || "",
          timestamp: now,
        });
      });
    } else {
      // --- Parent Product Group Delete ---
      groupDeleted = true;

      await db.runTransaction(async (transaction) => {
        const snap = await transaction.get(docRef);
        const catalogFiltersSnap = await transaction.get(catalogFiltersRef);
        if (!snap.exists) {
          throw new Error("Product group not found.");
        }

        const data = snap.data() || {};
        const variants = Array.isArray(data.variants) ? data.variants : [];
        let totalStock = 0;
        let netWeightTotal = 0;
        let grossWeightTotal = 0;

        if (variants.length > 0) {
          // Schema A: Embedded product group document
          const totalVariantsCount = variants.length;
          totalStock = variants.reduce(
            (sum: number, v: { currentStock?: number }) => sum + Number(v.currentStock || 0),
            0
          );
          netWeightTotal = variants.reduce(
            (sum: number, v: { netWeightPerUnit?: number; totalUnits?: number }) =>
              sum + Number(v.netWeightPerUnit || 0) * Number(v.totalUnits || 0),
            0
          );
          grossWeightTotal = variants.reduce(
            (sum: number, v: { grossWeightPerUnit?: number; totalUnits?: number }) =>
              sum + Number(v.grossWeightPerUnit || 0) * Number(v.totalUnits || 0),
            0
          );

          transaction.delete(docRef);

          transaction.set(
            metaCountsRef,
            {
              totalGroups: FieldValue.increment(-1),
              totalVariants: FieldValue.increment(-totalVariantsCount),
              updatedAt: now,
            },
            { merge: true }
          );

          transaction.set(
            dashboardSummaryRef,
            {
              totalProducts: FieldValue.increment(-1),
              availableStock: FieldValue.increment(-totalStock),
              netWeightTotal: FieldValue.increment(-netWeightTotal),
              grossWeightTotal: FieldValue.increment(-grossWeightTotal),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta(variants, [])).map(([key, value]) => [key, FieldValue.increment(value)])),
              updatedAt: now,
            },
            { merge: true }
          );
        } else {
          // Schema B: Flat document group (delete this doc and any other docs sharing the groupId/name)
          const targetGroupId = data.groupId;
          const groupName = data.name;

          let groupDocsQuery: FirebaseFirestore.Query = db.collection("products");
          if (targetGroupId) {
            groupDocsQuery = groupDocsQuery.where("groupId", "==", targetGroupId);
          } else if (groupName) {
            groupDocsQuery = groupDocsQuery.where("name", "==", groupName);
          }

          const groupDocsSnap = await groupDocsQuery.get();
          const docsToDelete = groupDocsSnap.empty ? [snap] : groupDocsSnap.docs;

          for (const d of docsToDelete) {
            const dData = d.data() || {};
            const units = Number(dData.totalUnits || 0);
            totalStock += Number(dData.currentStock || units);
            netWeightTotal += Number(dData.netWeightPerUnit || 0) * units;
            grossWeightTotal += Number(dData.grossWeightPerUnit || 0) * units;
            transaction.delete(d.ref);
          }

          transaction.set(
            metaCountsRef,
            {
              totalGroups: FieldValue.increment(-1),
              totalVariants: FieldValue.increment(-docsToDelete.length),
              updatedAt: now,
            },
            { merge: true }
          );

          transaction.set(
            dashboardSummaryRef,
            {
              totalProducts: FieldValue.increment(-1),
              availableStock: FieldValue.increment(-totalStock),
              netWeightTotal: FieldValue.increment(-netWeightTotal),
              grossWeightTotal: FieldValue.increment(-grossWeightTotal),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta(docsToDelete.map((d) => d.data() as any), [])).map(([key, value]) => [key, FieldValue.increment(value)])),
              updatedAt: now,
            },
            { merge: true }
          );
        }

        // Maintain catalog_filters projection idempotently
        const groupRemovals =
          variants.length > 0
            ? variants.map((v: any) => ({ finish: v.finish, size: v.size }))
            : [{ finish: data.finish, size: data.size }];

        const updatedFilters = computeUpdatedFilterFacets(
          catalogFiltersSnap.exists ? (catalogFiltersSnap.data() as CatalogFiltersData) : undefined,
          {
            removals: groupRemovals,
          }
        );
        transaction.set(catalogFiltersRef, updatedFilters, { merge: true });

        // Record activity in inventory_movements
        const activityId = `act_del_grp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const activityRef = db.collection("inventory_movements").doc(activityId);
        transaction.set(activityRef, {
          movementId: activityId,
          groupId: docRef.id,
          variantId: docRef.id,
          productName: data.name || "Product",
          finish: variants.length === 1 ? (variants[0].finish || "Not available") : (variants.length > 1 ? `${variants.length} finishes` : "Not available"),
          size: variants.length === 1 ? (variants[0].size || "Not available") : (variants.length > 1 ? "All sizes" : "Not available"),
          sku: variants.length === 1 ? (variants[0].sku || "") : "",
          movementType: "product_deleted",
          quantity: totalStock,
          delta: -totalStock,
          previousStock: totalStock,
          resultingStock: 0,
          reference: "Product Deleted",
          note: `Deleted product group "${data.name || "Product"}" (${totalStock} units retired across ${variants.length} variant(s))`,
          searchPrefixes: buildSearchPrefixes(
            data.name,
            variants.length === 1 ? variants[0].finish : "",
            variants.length === 1 ? variants[0].size : "",
            "Product Deleted"
          ),
          adminEmail: admin.email || "",
          timestamp: now,
        });
      });
    }

    invalidateProductCountsCache();
    invalidateProductCursorSnapshot(docRef.id);
    invalidateInventorySummaryCache();
    invalidateDashboardCache();
    invalidateCatalogFiltersCache();

    return NextResponse.json({
      success: true,
      groupDeleted,
      groupId: docRef.id,
      deletedVariantId: variantId || null,
      updatedVariantCount,
      updatedCombinedStock,
      updatedTotalUnits,
      deletedVariantInfo,
    });
  } catch (error) {
    console.error("Failed to delete product or variant:", error);
    const msg = error instanceof Error ? error.message : "Unable to delete product.";
    const status =
      msg.includes("Authentication") || msg.includes("authorized")
        ? 401
        : msg.includes("FINAL_VARIANT_POLICY")
          ? 409
          : msg.includes("not found")
            ? 404
            : 400;

    return NextResponse.json({ error: msg }, { status });
  }
}
