import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";

export const dynamic = "force-dynamic";

export type ReportUserOption = {
  uid: string;
  name: string;
};

/**
 * GET /api/admin/reports/users
 *
 * Read-only projection for the Reports user filter. This deliberately does
 * not use /api/admin/users because that route is reserved for user management
 * and must remain admin-only.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);

    const snapshot = await getAdminDb().collection("users").get();
    const users = snapshot.docs
      .map((doc) => {
        const data = doc.data() || {};
        const name = typeof data.name === "string" && data.name.trim()
          ? data.name.trim()
          : typeof data.email === "string" && data.email.includes("@")
            ? data.email.split("@")[0]
            : "User";

        return {
          uid: doc.id,
          name,
        } satisfies ReportUserOption;
      })
      .sort((left, right) => left.name.localeCompare(right.name));

    return NextResponse.json({ users });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load report users.";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
