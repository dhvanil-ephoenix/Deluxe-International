import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { stockMovementSchema } from "@/lib/validation";
import { invalidateInventorySummaryCache } from "@/lib/inventory-cache";
import { invalidateDashboardCache, invalidateMovementChartCache } from "@/lib/dashboard-cache";
import { invalidateProductCursorSnapshot } from "@/lib/products-server";
import { removeUndefinedFields, sanitizeVariantForFirestore } from "@/lib/firestore-sanitize";
import { inventoryStatusDelta, inventoryStockStatusValues } from "@/lib/inventory-summary";
import { buildSearchPrefixes } from "@/lib/search-prefixes";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parseResult = stockMovementSchema.safeParse(rawBody);
    if (!parseResult.success) {
      const firstIssue = parseResult.error.issues[0];
      const errorMessage = firstIssue ? `${firstIssue.path.join(".") || "payload"}: ${firstIssue.message}` : "Validation failed.";
      return NextResponse.json({ error: errorMessage }, { status: 400 });
    }

    const payload = parseResult.data;

    if (!Number.isInteger(payload.quantity) || payload.quantity <= 0) {
      return NextResponse.json({ error: "Quantity must be a positive integer." }, { status: 400 });
    }

    const totalSellingAmount = payload.totalSellingAmount ?? payload.sellingAmount;
    const sellingPricePerUnit = payload.sellingPricePerUnit ?? (
      payload.sellingAmount !== undefined ? payload.sellingAmount / payload.quantity : undefined
    );
    if (
      payload.type === "out" &&
      (totalSellingAmount === undefined || !Number.isFinite(totalSellingAmount) || totalSellingAmount < 0 ||
        sellingPricePerUnit === undefined || !Number.isFinite(sellingPricePerUnit) || sellingPricePerUnit < 0)
    ) {
      return NextResponse.json({ error: "Selling price per unit must be a valid non-negative number for Stock Out." }, { status: 400 });
    }

    const db = getAdminDb();
    const productsCol = db.collection("products");

    // 1. Resolve product doc reference cleanly (synthetics stripped)
    const cleanedId = payload.groupId.replace(/^(parent:|name:)/, "").trim();
    let resolvedDocRef = productsCol.doc(cleanedId || payload.groupId);

    const movementId = payload.idempotencyKey || `mov_${Date.now()}_${randomUUID().slice(0, 8)}`;
    const movementRef = db.collection("inventory_movements").doc(movementId);
    const dashboardSummaryRef = db.collection("metadata").doc("dashboard_summary");
    const now = new Date();

    const delta = payload.type === "in" ? payload.quantity : -payload.quantity;

    const result = await db.runTransaction(async (transaction) => {
      // 1. Check idempotency inside transaction
      const existingMovement = await transaction.get(movementRef);

      if (existingMovement.exists) {
        const existingData = existingMovement.data() || {};
        // Safety: verify that reusing the key is for the identical movement parameters
        const isMatchingMovement =
          existingData.variantId === payload.variantId &&
          Math.abs(Number(existingData.delta || 0)) === payload.quantity &&
          ((payload.type === "in" && existingData.movementType === "received") ||
           (payload.type === "out" && existingData.movementType === "issued" && Number(existingData.sellingAmount) === totalSellingAmount));

        if (!isMatchingMovement) {
          throw new Error("Idempotency key reuse conflict: this key was already used for a different movement operation.");
        }

        return {
          duplicate: true,
          data: {
            movementId,
            resultingStock: Number(existingData.resultingStock || 0),
            previousStock: Number(existingData.previousStock || 0),
            groupId: payload.groupId,
            variantId: payload.variantId,
            delta: Number(existingData.delta || 0),
          },
        };
      }

      // 2. Fetch settings for dynamic rule enforcement
      const settingsRef = db.collection("metadata").doc("app_settings");
      const settingsDoc = await transaction.get(settingsRef);

      const settingsData = settingsDoc.data() || {};
      const allowNegative = Boolean(settingsData.allowNegativeStock);

      // 3. Fetch product group document within transaction (single read!)
      let productDoc = await transaction.get(resolvedDocRef);

      if (!productDoc.exists && payload.variantId) {
        // Fallback for legacy standalone variant document
        const altRef = productsCol.doc(payload.variantId);
        const altDoc = await transaction.get(altRef);
        if (altDoc.exists) {
          resolvedDocRef = altRef;
          productDoc = altDoc;
        }
      }

      if (!productDoc.exists) {
        throw new Error(`Product group "${payload.groupId}" not found.`);
      }

      const productData = productDoc.data() || {};
      const variants = Array.isArray(productData.variants) ? productData.variants : [];

      // Find target variant by ID or synthetic finish+size ID
      let targetIdx = variants.findIndex((v: { id?: string; finish?: string; size?: string }) => {
        if (v.id && v.id === payload.variantId) return true;
        const syntheticId = `${productDoc.id}_${v.finish}_${v.size}`;
        return syntheticId === payload.variantId;
      });

      // If document represents a single legacy product without variants array
      if (targetIdx === -1 && (!variants || variants.length === 0) && (productDoc.id === payload.variantId || productDoc.id === payload.groupId)) {
        const previousStock = Number(productData.currentStock ?? productData.totalUnits ?? 0);
        const resultingStock = previousStock + delta;

        if (!allowNegative && resultingStock < 0) {
          throw new Error(`Insufficient stock. Current stock is ${previousStock}, cannot remove ${payload.quantity}.`);
        }

        transaction.set(
          resolvedDocRef,
          {
            currentStock: resultingStock,
            combinedStock: resultingStock,
            variantStockStatuses: [resultingStock === 0 ? "out" : resultingStock < 10 ? "low" : "in-stock"],
            updatedAt: now,
          },
          { merge: true }
        );

        const moveFinish1 = (productData.finish || "").trim() || "Not available";
        const moveSize1 = (productData.size || "").trim() || "Not available";
        const moveRef1 = payload.reference?.trim() || (payload.type === "in" ? "Stock Received" : "Stock Dispatched");
        const moveNote1 = payload.note?.trim() || `${payload.type === "in" ? "Received" : "Dispatched"} ${payload.quantity} units for ${moveFinish1} / ${moveSize1}`;

        transaction.set(movementRef, {
          movementId,
          groupId: productDoc.id,
          variantId: payload.variantId,
          productName: productData.name || "Product",
          finish: moveFinish1,
          size: moveSize1,
          sku: productData.sku || "",
          movementType: payload.type === "in" ? "received" : "issued",
          quantity: payload.quantity,
          delta,
          previousStock,
          resultingStock,
          reference: moveRef1,
          note: moveNote1,
          searchPrefixes: buildSearchPrefixes(productData.name, moveFinish1, moveSize1, moveRef1),
          adminEmail: admin.email || "",
          timestamp: now,
          ...(payload.type === "out" ? {
            sellingAmount: totalSellingAmount,
            sellingPricePerUnit,
          } : {}),
        });

        transaction.set(
          dashboardSummaryRef,
          {
            availableStock: FieldValue.increment(delta),
              ...Object.fromEntries(Object.entries(inventoryStatusDelta([productData], [{ ...productData, currentStock: resultingStock }])).map(([key, value]) => [key, FieldValue.increment(value)])),
            updatedAt: now,
          },
          { merge: true }
        );

        return {
          duplicate: false,
          data: {
            movementId,
            previousStock,
            resultingStock,
            newCombinedStock: resultingStock,
            groupId: productDoc.id,
            variantId: payload.variantId,
            delta,
          },
        };
      }

      if (targetIdx === -1) {
        throw new Error("Target variant not found in product group.");
      }

      const targetVariant = variants[targetIdx];
      const previousStock = Number(targetVariant.currentStock ?? targetVariant.totalUnits ?? 0);
      const resultingStock = previousStock + delta;

      if (!allowNegative && resultingStock < 0) {
        throw new Error(`Insufficient stock. Current stock is ${previousStock}, cannot remove ${payload.quantity}.`);
      }

      // 4. Update variant stock inside variants array with safe sanitization
      const updatedVariants = variants.map((v: any, idx: number) => {
        if (idx === targetIdx) {
          return sanitizeVariantForFirestore({
            ...targetVariant,
            currentStock: resultingStock,
          });
        }
        return sanitizeVariantForFirestore({
          ...v,
          currentStock: Number(v.currentStock ?? v.totalUnits ?? 0),
        });
      });

      const newCombinedStock = updatedVariants.reduce(
        (sum: number, v: { currentStock?: number; totalUnits?: number }) =>
          sum + Number(v.currentStock ?? v.totalUnits ?? 0),
        0
      );

      // 5. Update product document
      transaction.set(
        resolvedDocRef,
        removeUndefinedFields({
          variants: updatedVariants,
          totalUnits: updatedVariants.reduce(
            (sum: number, variant: { totalUnits?: number }) => sum + Number(variant.totalUnits || 0),
            0
          ),
          combinedStock: newCombinedStock,
          variantStockStatuses: inventoryStockStatusValues(updatedVariants),
          updatedAt: now,
        }),
        { merge: true }
      );

      // 6. Append movement audit ledger
      const moveFinish2 = (targetVariant.finish || "").trim() || "Not available";
      const moveSize2 = (targetVariant.size || "").trim() || "Not available";
      const moveRef2 = payload.reference?.trim() || (payload.type === "in" ? "Stock Received" : "Stock Dispatched");
      const moveNote2 = payload.note?.trim() || `${payload.type === "in" ? "Received" : "Dispatched"} ${payload.quantity} units for ${moveFinish2} / ${moveSize2}`;

      transaction.set(movementRef, {
        movementId,
        groupId: productDoc.id,
        variantId: payload.variantId,
        productName: productData.name || "Product",
        finish: moveFinish2,
        size: moveSize2,
        sku: targetVariant.sku || "",
        movementType: payload.type === "in" ? "received" : "issued",
        quantity: payload.quantity,
        delta,
        previousStock,
        resultingStock,
        reference: moveRef2,
        note: moveNote2,
        searchPrefixes: buildSearchPrefixes(productData.name, moveFinish2, moveSize2, moveRef2),
        adminEmail: admin.email || "",
        timestamp: now,
        ...(payload.type === "out" ? {
          sellingAmount: totalSellingAmount,
          sellingPricePerUnit,
        } : {}),
      });

      // 7. Update dashboard summary projection
      transaction.set(
        dashboardSummaryRef,
        {
          availableStock: FieldValue.increment(delta),
          ...Object.fromEntries(Object.entries(inventoryStatusDelta([targetVariant], [{ ...targetVariant, currentStock: resultingStock }])).map(([key, value]) => [key, FieldValue.increment(value)])),
          updatedAt: now,
        },
        { merge: true }
      );

      return {
        duplicate: false,
        data: {
          movementId,
          previousStock,
          resultingStock,
          newCombinedStock,
          groupId: productDoc.id,
          variantId: payload.variantId,
          delta,
        },
      };
    });

    if (!result.duplicate) {
      invalidateInventorySummaryCache();
      invalidateDashboardCache();
      invalidateMovementChartCache();
      invalidateProductCursorSnapshot(resolvedDocRef.id);
    }

    return NextResponse.json(
      {
        success: true,
        movementApplied: !result.duplicate,
        ...result.data,
      },
      { status: result.duplicate ? 200 : 201 }
    );
  } catch (error) {
    console.error("Failed to execute stock movement:", error);

    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return NextResponse.json(
        { error: issue ? `${issue.path.join(".") || "payload"}: ${issue.message}` : "Invalid payload." },
        { status: 400 }
      );
    }

    const msg = error instanceof Error ? error.message : "Unable to process stock movement.";
    const status =
      msg.includes("Authentication") || msg.includes("authorized")
        ? 401
        : msg.includes("Insufficient stock")
        ? 409
        : msg.includes("not found")
        ? 404
        : 400;

    return NextResponse.json({ error: msg }, { status });
  }
}
