import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminLayoutShell } from "@/components/admin/AdminLayoutShell";
import {
  ADMIN_SESSION_COOKIE,
  InvalidSessionCookieError,
  verifyAdminSessionCookie,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Admin Panel | Deluxe Inventory",
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const sessionCookie = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;

  if (!sessionCookie) {
    redirect("/login");
  }

  let user: { uid: string; email: string; role: string; name: string } | null = null;
  let isAuthenticated = false;

  try {
    const verified = await verifyAdminSessionCookie(sessionCookie);
    user = {
      uid: verified.access.uid,
      email: verified.access.email,
      role: verified.access.role,
      name: verified.access.name,
    };
    isAuthenticated = true;
  } catch (error) {
    if (error instanceof InvalidSessionCookieError) {
      // The login page's session check clears a definitively invalid cookie.
      console.warn(
        `[Auth] Invalid session cookie: ${error.code ?? error.message}`
      );
    } else {
      // Transient error (network issue, Firebase Admin SDK timeout, etc.).
      // Do NOT clear the cookie — the session may still be valid.
      console.error("[Auth] Transient session verification error:", error);
    }
    isAuthenticated = false;
  }

  if (!isAuthenticated || !user) {
    redirect("/login");
  }

  return <AdminLayoutShell user={user}>{children}</AdminLayoutShell>;
}
