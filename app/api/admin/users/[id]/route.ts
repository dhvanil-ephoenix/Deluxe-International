import { NextRequest, NextResponse } from "next/server";
import { invalidateUserAccessCache, requireAdmin } from "@/lib/auth";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { updateUserSchema } from "@/lib/validation";
import { invalidateUsersCache } from "@/lib/users-cache";
import { buildSearchPrefixes } from "@/lib/search-prefixes";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/users/[id]
 *
 * Updates a user's profile, role, or active status (activate/deactivate):
 * 1. Checks admin authorization.
 * 2. Prevents admins from deactivating or demoting themselves.
 * 3. Updates Firebase Auth user record (`disabled`, `displayName`, and custom claims).
 * 4. Revokes active refresh tokens if disabled (invalidates active login sessions).
 * 5. Updates Firestore profile `users/{id}`.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const admin = await requireAdmin(request);
    if (admin.access.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient privileges. Only administrators can modify user accounts." },
        { status: 403 }
      );
    }

    const targetUid = params.id;
    if (!targetUid) {
      return NextResponse.json({ error: "User ID is required." }, { status: 400 });
    }

    const body = await request.json();
    const payload = updateUserSchema.parse(body);

    const adminAuth = getAdminAuth();
    const db = getAdminDb();

    const currentAdminUid = admin.uid || admin.access?.uid || (admin as any).user_id;

    // Prevent modifying own active status or demoting self
    if (currentAdminUid === targetUid) {
      if (payload.enabled === false) {
        return NextResponse.json(
          { error: "You cannot deactivate your own account." },
          { status: 400 }
        );
      }
      if (payload.role && payload.role !== "admin") {
        return NextResponse.json(
          { error: "You cannot remove administrator privileges from your own account." },
          { status: 400 }
        );
      }
    }

    // 1. Prepare updates for Firebase Auth
    const authUpdate: { displayName?: string; disabled?: boolean } = {};
    if (typeof payload.name === "string") authUpdate.displayName = payload.name;
    if (typeof payload.enabled === "boolean") authUpdate.disabled = !payload.enabled;

    if (Object.keys(authUpdate).length > 0) {
      try {
        await adminAuth.updateUser(targetUid, authUpdate);
      } catch (authErr) {
        console.warn(`Could not update Auth record for ${targetUid}:`, authErr);
      }
    }

    // 2. If deactivated, revoke all refresh tokens immediately
    if (payload.enabled === false) {
      try {
        await adminAuth.revokeRefreshTokens(targetUid);
      } catch (revokeErr) {
        console.warn(`Could not revoke refresh tokens for ${targetUid}:`, revokeErr);
      }
    }

    // 3. Update Custom Claims if role changed
    if (payload.role) {
      try {
        await adminAuth.setCustomUserClaims(targetUid, {
          role: payload.role,
          admin: payload.role === "admin",
        });
      } catch {
        // non-fatal
      }
    }

    // 4. Update Firestore Profile
    const profileUpdate: Record<string, unknown> = {
      updatedAt: new Date(),
      updatedBy: admin.email || "admin",
    };
    if (typeof payload.name === "string") profileUpdate.name = payload.name;
    if (payload.role) profileUpdate.role = payload.role;
    if (typeof payload.enabled === "boolean") profileUpdate.enabled = payload.enabled;

    const userDocRef = db.collection("users").doc(targetUid);
    const existingDoc = await userDocRef.get();
    if (!existingDoc.exists) {
      try {
        const authUser = await adminAuth.getUser(targetUid);
        if (authUser.email) profileUpdate.email = authUser.email;
        profileUpdate.createdAt = authUser.metadata?.creationTime
          ? new Date(authUser.metadata.creationTime)
          : new Date();
        profileUpdate.createdBy = admin.email || "admin";
      } catch {
        // Fallback
      }
    }

    const existingData = existingDoc.data() || {};
    const nextName = typeof profileUpdate.name === "string" ? profileUpdate.name : existingData.name;
    const nextEmail = typeof profileUpdate.email === "string" ? profileUpdate.email : existingData.email;
    profileUpdate.searchPrefixes = buildSearchPrefixes(nextName, nextEmail);

    await userDocRef.set(profileUpdate, { merge: true });
    invalidateUserAccessCache(targetUid);
    invalidateUsersCache();

    return NextResponse.json({
      success: true,
      message: "User account updated successfully.",
    });
  } catch (error) {
    console.error("Failed to update user account:", error);
    const msg = error instanceof Error ? error.message : "Unable to update user account.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

/**
 * DELETE /api/admin/users/[id]
 *
 * Permanently deletes a user account:
 * 1. Verifies administrator authorization.
 * 2. Prevents admins from deleting their own account.
 * 3. Prevents deleting the primary system admin account (ADMIN_EMAIL).
 * 4. Deletes the Firebase Auth user record.
 * 5. Deletes the user profile document in Firestore (`users/{id}`).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const admin = await requireAdmin(request);
    if (admin.access.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient privileges. Only administrators can delete user accounts." },
        { status: 403 }
      );
    }

    const targetUid = params.id;
    if (!targetUid) {
      return NextResponse.json({ error: "User ID is required." }, { status: 400 });
    }

    const adminAuth = getAdminAuth();
    const db = getAdminDb();
    const currentAdminUid = admin.uid || admin.access?.uid || (admin as any).user_id;

    if (currentAdminUid === targetUid) {
      return NextResponse.json(
        { error: "You cannot delete your own account." },
        { status: 400 }
      );
    }

    // Protect primary admin from deletion
    const primaryAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (primaryAdminEmail) {
      try {
        const targetUser = await adminAuth.getUser(targetUid);
        if (targetUser.email && targetUser.email.toLowerCase() === primaryAdminEmail) {
          return NextResponse.json(
            { error: "The primary system administrator account cannot be deleted." },
            { status: 400 }
          );
        }
      } catch {
        // Auth record not found or inaccessible; proceed to clean up document
      }
    }

    // 1. Delete from Firebase Auth
    try {
      await adminAuth.deleteUser(targetUid);
    } catch (authErr: any) {
      if (authErr?.code !== "auth/user-not-found") {
        console.warn(`Could not delete Auth record for ${targetUid}:`, authErr);
      }
    }

    // 2. Delete Firestore Profile
    await db.collection("users").doc(targetUid).delete();
    invalidateUserAccessCache(targetUid);
    invalidateUsersCache();

    return NextResponse.json({
      success: true,
      message: "User account deleted successfully.",
    });
  } catch (error) {
    console.error("Failed to delete user account:", error);
    const msg = error instanceof Error ? error.message : "Unable to delete user account.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

