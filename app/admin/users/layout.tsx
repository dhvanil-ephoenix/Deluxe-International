import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, verifyAdminSessionCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function UsersLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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

  return <>{children}</>;
}
