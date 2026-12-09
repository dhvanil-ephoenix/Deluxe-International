import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { rebuildCatalogFilters } from "@/lib/catalog-filters-server";
import { invalidateProductCountsCache } from "@/lib/products-server";
import { invalidateDashboardCache } from "@/lib/dashboard-cache";
import { invalidateInventorySummaryCache } from "@/lib/inventory-cache";
import { deleteProductImage } from "@/lib/cloudinary";
import type { ImportGroupPayload } from "@/lib/validation";
import { removeUndefinedFields, sanitizeVariantForFirestore } from "@/lib/firestore-sanitize";
import { inventoryStatusDelta, inventoryStockStatusValues } from "@/lib/inventory-summary";

export const dynamic = "force-dynamic";

export type { ImportGroupPayload };

async function cleanupImportedImages(group: ImportGroupPayload) {
  const publicIds = new Set<string>();
  if (group.image?.public_id && group.image.public_id !== "external") {
    publicIds.add(group.image.public_id);
  }
  for (const variant of group.variants) {
    if (variant.image?.public_id && variant.image.public_id !== "external") {
      publicIds.add(variant.image.public_id);
    }
  }

  await Promise.all(
    Array.from(publicIds).map(async (publicId) => {
      try {
        await deleteProductImage(publicId);
      } catch (cleanupError) {
        console.error(`Failed to clean up imported Cloudinary image ${publicId}:`, cleanupError);
      }
    })
  );
}

/**
 * POST /api/admin/import/execute
 *
 * Executes the verified batch import:
 * - Grouped by Product Group Key
 * - Resolves existing groups by groupKey/name to prevent silent overwrites or duplicate corruption
 * - Updates metadata counters atomically
 * - Returns detailed row-level summary
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    // Allow any authorized user (admin, staff)
    if (!admin.access.enabled) {
      return NextResponse.json(
        { error: "User access is disabled." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const groups: ImportGroupPayload[] = Array.isArray(body.groups) ? body.groups : [];

    if (groups.length === 0) {
      return NextResponse.json({ error: "No product groups provided for import." }, { status: 400 });
    }

    const db = getAdminDb();
    const productsCol = db.collection("products");
    const metaCountsRef = db.collection("metadata").doc("product_counts");
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const now = new Date();

    let groupsCreated = 0;
    let variantsCreated = 0;
    let rowsImported = 0;
    let duplicateConflicts = 0;
    const errors: { row?: number; groupKey?: string; message: string }[] = [];

    // Process each product group in Firestore transaction / batch
    for (const grp of groups) {
      try {
        const groupNameTrimmed = grp.name.trim();

        if (!groupNameTrimmed) {
          errors.push({ groupKey: grp.name, message: "Missing product name." });
          await cleanupImportedImages(grp);
          continue;
        }

        // Check if group already exists by checking name
        const existingByName = await productsCol
          .where("name", "==", groupNameTrimmed)
          .limit(1)
          .get();

        if (!existingByName.empty) {
          duplicateConflicts++;
          errors.push({
            groupKey: grp.name,
            message: `Product group "${groupNameTrimmed}" already exists in catalog. Overwriting skipped.`,
          });
          await cleanupImportedImages(grp);
          continue;
        }

        // Generate stable parent doc
        const newDocRef = productsCol.doc();

        // Server-assigned stable variant IDs
        const preparedVariants = grp.variants.map((v, idx) => {
          const variantImage = v.image || (v.imageUrl ? { secure_url: v.imageUrl, public_id: "external" } : undefined);
          return sanitizeVariantForFirestore(
            {
              id: `${newDocRef.id}_var_${idx + 1}_${Date.now()}`,
              finish: v.finish.trim(),
              size: v.size.trim(),
              sku: v.sku?.trim() || `${groupNameTrimmed.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, "PROD")}-${v.finish.slice(0, 2).toUpperCase()}-${v.size.replace(/[^a-zA-Z0-9]/g, "")}`,
              totalUnits: Number(v.totalUnits || 0),
              currentStock: Number(v.totalUnits || 0),
              netWeightPerUnit: Number(v.netWeightPerUnit || 0),
              grossWeightPerUnit: Number(v.grossWeightPerUnit || 0),
              active: true,
              ...(variantImage ? { image: variantImage } : {}),
            },
            `${newDocRef.id}_var_${idx + 1}_${Date.now()}`
          );
        });

        const finishes = Array.from(new Set(preparedVariants.map((v) => v.finish.toLowerCase())));
        const sizes = Array.from(new Set(preparedVariants.map((v) => v.size.toLowerCase())));

        const totalUnits = preparedVariants.reduce((sum, v) => sum + v.totalUnits, 0);
        const combinedStock = totalUnits;
        const netWeightSum = preparedVariants.reduce(
          (sum, v) => sum + v.netWeightPerUnit * v.totalUnits,
          0
        );
        const grossWeightSum = preparedVariants.reduce(
          (sum, v) => sum + v.grossWeightPerUnit * v.totalUnits,
          0
        );

        await db.runTransaction(async (transaction) => {
          transaction.set(
            newDocRef,
            removeUndefinedFields({
              name: groupNameTrimmed,
              groupId: newDocRef.id,
              image: grp.image || (grp.imageUrl ? { secure_url: grp.imageUrl, public_id: "external" } : null),
              variants: preparedVariants,
              variantFinishes: finishes,
              variantSizes: sizes,
              totalVariants: preparedVariants.length,
              totalUnits,
              combinedStock,
              variantStockStatuses: inventoryStockStatusValues(preparedVariants),
              createdAt: now,
              updatedAt: now,
              createdBy: admin.email || "admin",
            })
          );

          transaction.set(
            metaCountsRef,
            {
              totalGroups: FieldValue.increment(1),
              totalVariants: FieldValue.increment(preparedVariants.length),
              updatedAt: now,
            },
            { merge: true }
          );

          transaction.set(
            dashboardSummaryRef,
            {
              totalProducts: FieldValue.increment(1),
              availableStock: FieldValue.increment(combinedStock),
              netWeightTotal: FieldValue.increment(netWeightSum),
              grossWeightTotal: FieldValue.increment(grossWeightSum),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta([], preparedVariants)).map(([key, value]) => [key, FieldValue.increment(value)])),
              updatedAt: now,
            },
            { merge: true }
          );
        });

        groupsCreated += 1;
        variantsCreated += preparedVariants.length;
        rowsImported += grp.variants.length;
      } catch (grpErr) {
        await cleanupImportedImages(grp);
        errors.push({
          groupKey: grp.groupKey,
          message: grpErr instanceof Error ? grpErr.message : "Failed to import group.",
        });
      }
    }

    if (groupsCreated > 0) {
      invalidateProductCountsCache();
      invalidateDashboardCache();
      invalidateInventorySummaryCache();
      await rebuildCatalogFilters(db).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      summary: {
        groupsCreated,
        variantsCreated,
        rowsImported,
        duplicateConflicts,
        rejectedRows: errors.length,
      },
      errors,
    });
  } catch (error) {
    console.error("Batch import execution failed:", error);
    const msg = error instanceof Error ? error.message : "Failed to execute import.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
