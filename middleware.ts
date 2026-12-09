import { NextResponse, type NextRequest } from "next/server";

const ADMIN_SESSION_COOKIE = "deluxe_admin_session";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // The admin layout verifies the cookie before rendering protected content.
  if (pathname === "/") {
    const destination = request.cookies.has(ADMIN_SESSION_COOKIE) ? "/admin" : "/login";
    return NextResponse.redirect(new URL(destination, request.url));
  }

  if (pathname.startsWith("/admin")) {
    const sessionCookie = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    if (!sessionCookie) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/admin/:path*"],
};
