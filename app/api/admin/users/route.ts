import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { createUserSchema } from "@/lib/validation";
import { getCachedAuthUsers, getCachedUserProfiles, invalidateUsersCache, setCachedAuthUsers, setCachedUserProfiles } from "@/lib/users-cache";
import { buildSearchPrefixes } from "@/lib/search-prefixes";

export const dynamic = "force-dynamic";

export type AdminUserResponse = {
  uid: string;
  email: string;
  name: string;
  role: "admin" | "manager" | "staff";
  enabled: boolean;
  createdAt: string | null;
  lastLogin: string | null;
};

/**
 * GET /api/admin/users
 *
 * Server-side cursor paginated query of users collection:
 * - limit: 10 records per page (limit 11 to evaluate hasNextPage)
 * - cursor: document ID (uid)
 * - search: client search across page slice
 * - role: filter by role
 * - status: filter by active / inactive
 *
 * Returns list of users and active/inactive summary counters.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    // Only admin role can manage users
    if (admin.access.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient privileges. Only administrators can view users." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.min(Math.max(Number(searchParams.get("limit") || 10), 1), 50);
    const cursor = searchParams.get("cursor")?.trim() || "";
    const roleFilter = searchParams.get("role")?.trim().toLowerCase() || "all";
    const statusFilter = searchParams.get("status")?.trim().toLowerCase() || "all";
    const search = searchParams.get("search")?.trim().toLowerCase() || "";

    const adminAuth = getAdminAuth();
    const db = getAdminDb();
    const primaryAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    // Searchable profiles can be queried directly without loading Firebase Auth's
    // complete directory. Legacy profiles without searchPrefixes fall through to
    // the compatibility path below.
    if (search) {
      try {
        let searchQuery: FirebaseFirestore.Query = db.collection("users")
          .where("searchPrefixes", "array-contains", search)
          .orderBy("createdAt", "desc");
        if (roleFilter !== "all" && ["admin", "staff"].includes(roleFilter)) {
          searchQuery = searchQuery.where("role", "==", roleFilter);
        }
        if (statusFilter === "active") searchQuery = searchQuery.where("enabled", "==", true);
        if (statusFilter === "inactive") searchQuery = searchQuery.where("enabled", "==", false);
        if (cursor) {
          const cursorDoc = await db.collection("users").doc(cursor).get();
          if (cursorDoc.exists) searchQuery = searchQuery.startAfter(cursorDoc);
        }

        const [pageSnapshot, totalSnapshot, activeSnapshot, inactiveSnapshot] = await Promise.all([
          searchQuery.limit(limit + 1).get(),
          db.collection("users").count().get(),
          db.collection("users").where("enabled", "==", true).count().get(),
          db.collection("users").where("enabled", "==", false).count().get(),
        ]);
        const docs = pageSnapshot.docs.slice(0, limit);
        const users = docs.map((doc) => {
          const data = doc.data();
          return {
            uid: doc.id,
            email: String(data.email || ""),
            name: String(data.name || data.email?.split("@")[0] || "User"),
            role: ["admin", "manager", "staff"].includes(data.role) ? data.role : "staff",
            enabled: data.enabled !== false,
            createdAt: data.createdAt?.toDate?.()?.toISOString?.() || (typeof data.createdAt === "string" ? data.createdAt : null),
            lastLogin: null,
          } as AdminUserResponse;
        });
        return NextResponse.json({
          users,
          currentUserId: admin.uid || admin.access?.uid || (admin as any).user_id || "",
          hasNextPage: pageSnapshot.docs.length > limit,
          nextCursor: pageSnapshot.docs.length > limit && users.length ? users[users.length - 1].uid : null,
          summary: {
            total: totalSnapshot.data().count,
            active: activeSnapshot.data().count,
            inactive: inactiveSnapshot.data().count,
          },
        });
      } catch (searchError) {
        // Keep legacy profiles and older deployed indexes working while the
        // projection is populated. The existing path remains authoritative.
        console.warn("Direct user search projection unavailable; using compatibility path.", searchError);
      }
    }

    // 1. Fetch Firebase Auth users using Admin SDK pagination
    let authUsers = getCachedAuthUsers();
    if (!authUsers) {
      authUsers = [];
      let pageToken: string | undefined = undefined;
      do {
        const pageResult = await adminAuth.listUsers(1000, pageToken);
        authUsers.push(...pageResult.users);
        pageToken = pageResult.pageToken;
      } while (pageToken);
      setCachedAuthUsers(authUsers);
    }

    // 2. Fetch existing Firestore user profiles for metadata merge
    let firestoreUsersMap = getCachedUserProfiles();
    if (!firestoreUsersMap) {
      const firestoreUsersSnap = await db.collection("users").get();
      firestoreUsersMap = new Map<string, FirebaseFirestore.DocumentData>();
      firestoreUsersSnap.docs.forEach((doc) => {
        firestoreUsersMap!.set(doc.id, doc.data());
      });
      setCachedUserProfiles(firestoreUsersMap);
    }

    // 3. Merge Firebase Auth users and Firestore users using UID as the stable key (no duplicates)
    const mergedMap = new Map<string, AdminUserResponse>();

    for (const authUser of authUsers) {
      const firestoreData = firestoreUsersMap.get(authUser.uid);

      // Extract creation date
      let createdIso: string | null = null;
      if (firestoreData?.createdAt) {
        if (typeof firestoreData.createdAt.toDate === "function") {
          createdIso = firestoreData.createdAt.toDate().toISOString();
        } else if (firestoreData.createdAt instanceof Date) {
          createdIso = firestoreData.createdAt.toISOString();
        } else if (typeof firestoreData.createdAt === "string") {
          createdIso = firestoreData.createdAt;
        }
      } else if (authUser.metadata?.creationTime) {
        try {
          createdIso = new Date(authUser.metadata.creationTime).toISOString();
        } catch {
          createdIso = null;
        }
      }

      // Extract last login date
      let lastLoginIso: string | null = null;
      if (authUser.metadata?.lastSignInTime) {
        try {
          lastLoginIso = new Date(authUser.metadata.lastSignInTime).toISOString();
        } catch {
          lastLoginIso = null;
        }
      }

      // Determine display name
      const isPrimaryAdmin = Boolean(
        primaryAdminEmail && authUser.email?.toLowerCase() === primaryAdminEmail
      );
      const name =
        (typeof firestoreData?.name === "string" && firestoreData.name.trim()) ||
        (authUser.displayName && authUser.displayName.trim()) ||
        (isPrimaryAdmin ? "Administrator" : authUser.email ? authUser.email.split("@")[0] : "User");

      // Determine role (Firestore role -> customClaims.role -> primary admin -> staff fallback)
      let role: "admin" | "manager" | "staff" = "staff";
      if (
        firestoreData?.role &&
        ["admin", "manager", "staff"].includes(firestoreData.role)
      ) {
        role = firestoreData.role;
      } else if (
        authUser.customClaims?.role &&
        ["admin", "manager", "staff"].includes(authUser.customClaims.role)
      ) {
        role = authUser.customClaims.role;
      } else if (authUser.customClaims?.admin === true || isPrimaryAdmin) {
        role = "admin";
      }

      // Determine enabled status: disabled in Auth OR Firestore enabled === false means inactive
      const enabled = !authUser.disabled && firestoreData?.enabled !== false;

      mergedMap.set(authUser.uid, {
        uid: authUser.uid,
        email: authUser.email || firestoreData?.email || "",
        name,
        role,
        enabled,
        createdAt: createdIso,
        lastLogin: lastLoginIso,
      });
    }

    // Include any Firestore profiles not returned in authUsers list
    for (const [uid, firestoreData] of firestoreUsersMap.entries()) {
      if (!mergedMap.has(uid)) {
        let createdIso: string | null = null;
        if (firestoreData.createdAt) {
          if (typeof firestoreData.createdAt.toDate === "function") {
            createdIso = firestoreData.createdAt.toDate().toISOString();
          } else if (firestoreData.createdAt instanceof Date) {
            createdIso = firestoreData.createdAt.toISOString();
          } else if (typeof firestoreData.createdAt === "string") {
            createdIso = firestoreData.createdAt;
          }
        }

        mergedMap.set(uid, {
          uid,
          email: firestoreData.email || "",
          name: firestoreData.name || firestoreData.email?.split("@")[0] || "User",
          role: ["admin", "manager", "staff"].includes(firestoreData.role) ? firestoreData.role : "staff",
          enabled: firestoreData.enabled !== false,
          createdAt: createdIso,
          lastLogin: null,
        });
      }
    }

    // 4. Deterministic sorting: by createdAt descending, then by UID
    const allUsers = Array.from(mergedMap.values()).sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (timeB !== timeA) return timeB - timeA;
      return a.uid.localeCompare(b.uid);
    });

    // 5. Total summary counters across all merged accounts
    const totalCount = allUsers.length;
    const activeCount = allUsers.filter((u) => u.enabled).length;
    const inactiveCount = totalCount - activeCount;

    // 6. Filtering by role, status, and search query
    let filteredUsers = allUsers;

    if (roleFilter !== "all" && ["admin", "staff"].includes(roleFilter)) {
      filteredUsers = filteredUsers.filter((u) => u.role === roleFilter);
    }

    if (statusFilter === "active") {
      filteredUsers = filteredUsers.filter((u) => u.enabled);
    } else if (statusFilter === "inactive") {
      filteredUsers = filteredUsers.filter((u) => !u.enabled);
    }

    if (search) {
      filteredUsers = filteredUsers.filter(
        (u) =>
          u.name.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search)
      );
    }

    // 7. Cursor pagination
    let startIndex = 0;
    if (cursor) {
      const cursorIndex = filteredUsers.findIndex((u) => u.uid === cursor);
      if (cursorIndex >= 0) {
        startIndex = cursorIndex + 1;
      }
    }

    const pageDocs = filteredUsers.slice(startIndex, startIndex + limit);
    const hasNextPage = startIndex + limit < filteredUsers.length;
    const nextCursor = hasNextPage && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].uid : null;

    return NextResponse.json({
      users: pageDocs,
      currentUserId: admin.uid || admin.access?.uid || (admin as any).user_id || "",
      hasNextPage,
      nextCursor,
      summary: {
        total: totalCount,
        active: activeCount,
        inactive: inactiveCount,
      },
    });
  } catch (error) {
    console.error("Failed to query users:", error);
    const msg = error instanceof Error ? error.message : "Failed to query user accounts.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * POST /api/admin/users
 *
 * Creates a real Firebase Authentication user AND a Firestore profile:
 * 1. Checks admin authorization.
 * 2. Validates fields: name, email, password (>= 6 chars), role, enabled.
 * 3. Creates user in Firebase Auth with `createUser({ email, password, displayName, disabled })`.
 * 4. Saves profile in Firestore `users/{uid}`.
 * 5. Returns safe user data (NEVER returns passwords).
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (admin.access.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient privileges. Only administrators can create new users." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const payload = createUserSchema.parse(body);

    const adminAuth = getAdminAuth();
    const db = getAdminDb();

    // 1. Create Firebase Auth user
    let authUser;
    try {
      authUser = await adminAuth.createUser({
        email: payload.email,
        password: payload.password,
        displayName: payload.name,
        disabled: !payload.enabled,
      });
    } catch (authErr: unknown) {
      const code =
        typeof authErr === "object" && authErr !== null && "code" in authErr
          ? String((authErr as { code?: unknown }).code)
          : "";
      if (code === "auth/email-already-exists") {
        return NextResponse.json(
          { error: "A user with this email address already exists in Firebase Authentication." },
          { status: 409 }
        );
      }
      throw authErr;
    }

    // 2. Set Custom User Claims for role
    try {
      await adminAuth.setCustomUserClaims(authUser.uid, {
        role: payload.role,
        admin: payload.role === "admin",
      });
    } catch {
      // custom claims optional if profile exists
    }

    // 3. Store User Profile in Firestore `users/{uid}`
    const now = new Date();
    await db.collection("users").doc(authUser.uid).set({
      email: payload.email,
      name: payload.name,
      searchPrefixes: buildSearchPrefixes(payload.name, payload.email),
      role: payload.role,
      enabled: payload.enabled,
      createdAt: now,
      updatedAt: now,
      createdBy: admin.email || "admin",
    });
    invalidateUsersCache();

    return NextResponse.json(
      {
        success: true,
        user: {
          uid: authUser.uid,
          email: payload.email,
          name: payload.name,
          role: payload.role,
          enabled: payload.enabled,
          createdAt: now.toISOString(),
          lastLogin: null,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Failed to create user:", error);
    const msg = error instanceof Error ? error.message : "Unable to create user account.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
