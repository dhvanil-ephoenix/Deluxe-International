import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE } from "@/lib/auth";

export default function HomePage() {
  redirect(cookies().has(ADMIN_SESSION_COOKIE) ? "/admin" : "/login");
}
