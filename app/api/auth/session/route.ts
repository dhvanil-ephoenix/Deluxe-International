import type { DecodedIdToken } from "firebase-admin/auth";
import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/firebase-admin";
import {
  ADMIN_SESSION_COOKIE,
  InvalidSessionCookieError,
  SESSION_MAX_AGE_SECONDS,
  type UserAccess,
  getUserAccess,
  unauthorizedClearCookieResponse,
  verifyAdminSessionCookie,
} from "@/lib/auth";

const invalidTokenCodes = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/invalid-session-cookie",
]);

function getErrorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

export async function POST(request: Request) {
  let body: { idToken?: unknown };
  try {
    body = (await request.json()) as { idToken?: unknown };
  } catch {
    return NextResponse.json({ error: "A valid sign-in token is required." }, { status: 400 });
  }

  try {
    const { idToken } = body;
    if (typeof idToken !== "string" || !idToken) {
      return NextResponse.json({ error: "A valid sign-in token is required." }, { status: 400 });
    }

    let decoded: DecodedIdToken;
    try {
      decoded = await getAdminAuth().verifyIdToken(idToken);
    } catch (error) {
      const status = invalidTokenCodes.has(getErrorCode(error) ?? "") ? 401 : 500;
      return NextResponse.json(
        {
          error: status === 401 ? "The sign-in token is invalid or expired." : "Unable to create an admin session.",
        },
        { status }
      );
    }

    let access: UserAccess;
    try {
      access = await getUserAccess(decoded);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "This account is not authorized.";
      return NextResponse.json({ error: msg }, { status: 403 });
    }

    let sessionCookie: string;
    try {
      sessionCookie = await getAdminAuth().createSessionCookie(idToken, {
        expiresIn: SESSION_MAX_AGE_SECONDS * 1000,
      });
    } catch {
      return NextResponse.json({ error: "Unable to create an admin session." }, { status: 500 });
    }

    const response = NextResponse.json({ ok: true, uid: access.uid, role: access.role, name: access.name });
    response.cookies.set(ADMIN_SESSION_COOKIE, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return response;
  } catch (error) {
    console.error("Session creation error:", error);
    return NextResponse.json({ error: "Unable to create an admin session." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const cookie = request.headers.get("cookie")?.match(new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]+)`))?.[1];
  if (!cookie) return NextResponse.json({ authenticated: false }, { status: 401 });

  try {
    const { access } = await verifyAdminSessionCookie(cookie);
    return NextResponse.json({
      authenticated: true,
      uid: access.uid,
      role: access.role,
      name: access.name,
      email: access.email,
    });
  } catch (error) {
    if (error instanceof InvalidSessionCookieError) {
      return unauthorizedClearCookieResponse("Session expired. Please sign in again.");
    }
    if (
      error instanceof Error &&
      (error.message === "User access is disabled." ||
        error.message === "This account is not authorized for the admin panel.")
    ) {
      return NextResponse.json({ authenticated: false }, { status: 403 });
    }
    console.error("Session verification error:", error);
    return NextResponse.json({ error: "Unable to verify the admin session." }, { status: 503 });
  }
}
