import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { UsersView } from "@/components/admin/UsersView";
import { ADMIN_SESSION_COOKIE, verifyAdminSessionCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "User Management | Deluxe Inventory",
  description: "Manage admin users, roles, and access credentials.",
};

export default async function UsersPage() {
  const cookieStore = cookies();
  const sessionCookie = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;

  if (!sessionCookie) {
    redirect("/login");
  }

  try {
    const verified = await verifyAdminSessionCookie(sessionCookie);
    if (verified.access.role !== "admin") {
      redirect("/admin");
    }
  } catch {
    redirect("/login");
  }

  return <UsersView />;
}
