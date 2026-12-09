import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { appSettingsSchema, AppSettings } from "@/lib/validation";

export const dynamic = "force-dynamic";

const DEFAULT_APP_SETTINGS: AppSettings = {
  businessName: "Deluxe International",
  logoUrl: "",
  timeZone: "Asia/Kolkata",
  dateFormat: "DD-MMM-YYYY",
  weightUnit: "kg",
  defaultPageSize: 10,
  lowStockThreshold: 10,
  outOfStockThreshold: 0,
  allowNegativeStock: false,
  requireMovementNote: false,
  emailNotificationsEnabled: false,
  lowStockAlertEmail: "",
  schemaVersion: 1,
};

/**
 * GET /api/admin/settings
 *
 * Reads 1 document: `metadata/app_settings`.
 * Merges with DEFAULT_APP_SETTINGS for absent fields.
 * Includes safe system/environment metadata without exposing secrets.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);

    const db = getAdminDb();
    const doc = await db.collection("metadata").doc("app_settings").get();

    const data = doc.exists ? doc.data() || {} : {};

    const mergedSettings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...data,
      schemaVersion: 1,
    };

    let updatedAtIso: string | null = null;
    if (data.updatedAt) {
      if (typeof data.updatedAt.toDate === "function") {
        updatedAtIso = data.updatedAt.toDate().toISOString();
      } else if (data.updatedAt instanceof Date) {
        updatedAtIso = data.updatedAt.toISOString();
      } else if (typeof data.updatedAt === "string") {
        updatedAtIso = data.updatedAt;
      }
    }

    // Safe environment and project info
    const systemInfo = {
      appName: mergedSettings.businessName,
      nodeEnv: process.env.NODE_ENV || "development",
      firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "deluxe-inventory",
      schemaVersion: 1,
      lastUpdatedAt: updatedAtIso,
      updatedBy: data.updatedBy || null,
      currentUser: {
        email: admin.email || "",
        name: admin.access.name,
        role: admin.access.role,
      },
    };

    return NextResponse.json({
      settings: mergedSettings,
      systemInfo,
    });
  } catch (error) {
    console.error("Failed to load settings:", error);
    const msg = error instanceof Error ? error.message : "Failed to load application settings.";
    const status = msg.includes("Authentication") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * PUT /api/admin/settings
 *
 * Persists settings to `metadata/app_settings`:
 * 1. Requires role: 'admin' (staff cannot modify system settings).
 * 2. Validates all fields strictly via appSettingsSchema.
 * 3. Never allows allowNegativeStock to bypass core negative inventory protections.
 * 4. Merges and updates `updatedAt` and `updatedBy`.
 */
export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (admin.access.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient privileges. Only administrators can modify system settings." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const payload = appSettingsSchema.parse(body);

    const db = getAdminDb();
    const settingsRef = db.collection("metadata").doc("app_settings");

    const now = new Date();
    await settingsRef.set(
      {
        ...payload,
        updatedAt: now,
        updatedBy: admin.email || "admin",
      },
      { merge: true }
    );

    return NextResponse.json({
      success: true,
      message: "Settings saved successfully.",
      settings: payload,
      updatedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("Failed to save settings:", error);
    const msg = error instanceof Error ? error.message : "Unable to save settings.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
