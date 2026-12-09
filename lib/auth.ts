import type { DecodedIdToken } from "firebase-admin/auth";
import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "./firebase-admin";
import { serverCache } from "./server-cache";

export const ADMIN_SESSION_COOKIE = "deluxe_admin_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 5; // 5 days

export type UserRole = "admin" | "staff";
export type LegacyUserRole = UserRole | "manager";
export type UserAccess = { uid: string; email: string; role: LegacyUserRole; enabled: boolean; name: string };

const USER_ACCESS_TTL_MS = 15_000;

function userAccessCacheKey(uid: string) {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "default-project";
  return `auth-access:${projectId}:${uid}`;
}

export function invalidateUserAccessCache(uid: string) {
  serverCache.delete(userAccessCacheKey(uid));
}

function isUserRole(value: unknown): value is LegacyUserRole {
  return value === "admin" || value === "staff" || value === "manager";
}

// ---------------------------------------------------------------------------
// Firebase error classification helpers
// ---------------------------------------------------------------------------

/**
 * Error codes from Firebase Admin that mean the session token/cookie is
 * definitively invalid and should be cleared from the browser.
 * These are distinct from transient network/service errors where the cookie
 * may still be valid and should NOT be deleted.
 */
const INVALID_SESSION_COOKIE_CODES = new Set([
  "auth/argument-error",
  "auth/invalid-session-cookie",
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  // Occurs when the UID in the session cookie belongs to a different Firebase
  // project (e.g., a stale cookie from a dev/test project), or when the
  // Firebase Auth user record was deleted after the cookie was issued.
  // Treat as definitively invalid — not a transient error.
  "auth/user-not-found",
  "auth/user-disabled",
]);

function getFirebaseErrorCode(error: unknown): string | undefined {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
}

/**
 * Thrown when the session cookie/token is definitively invalid.
 * Callers should clear the cookie and redirect to login.
 * This is NOT thrown for transient Firebase Admin SDK / network errors.
 */
export class InvalidSessionCookieError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = "InvalidSessionCookieError";
  }
}

/**
 * Returns a 401 NextResponse with a Set-Cookie header that clears the
 * invalid session cookie.  Use this in API route error handlers when
 * requireAdmin() throws InvalidSessionCookieError.
 */
export function unauthorizedClearCookieResponse(message = "Authentication required.") {
  const response = NextResponse.json({ error: message }, { status: 401 });
  response.cookies.set(ADMIN_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}

// ---------------------------------------------------------------------------
// Core auth functions
// ---------------------------------------------------------------------------

export async function getUserAccess(decoded: DecodedIdToken): Promise<UserAccess> {
  if (!decoded.email) throw new Error("Authenticated email required.");

  const cached = serverCache.get<UserAccess>(userAccessCacheKey(decoded.uid));
  if (cached) return cached;

  // Check if primary superadmin configured via environment variable
  const primaryAdminEmail = process.env.ADMIN_EMAIL?.trim();

  try {
    const profile = await getAdminDb().collection("users").doc(decoded.uid).get();
    if (profile.exists) {
      const data = profile.data() ?? {};
      const role = isUserRole(data.role) ? data.role : null;
      if (!role || data.enabled === false) throw new Error("User access is disabled.");
      const access = {
        uid: decoded.uid,
        email: decoded.email,
        role,
        enabled: true,
        name:
          (typeof data.name === "string" && data.name.trim()) ||
          (typeof decoded.name === "string" && decoded.name.trim()) ||
          decoded.email,
      } satisfies UserAccess;
      serverCache.set(userAccessCacheKey(decoded.uid), access, USER_ACCESS_TTL_MS);
      return access;
    }
  } catch (error) {
    if (error instanceof Error && error.message === "User access is disabled.") {
      throw error;
    }
    // Fallback to ADMIN_EMAIL environment variable check
  }

  if (primaryAdminEmail && decoded.email.toLowerCase() === primaryAdminEmail.toLowerCase()) {
    const access = {
      uid: decoded.uid,
      email: decoded.email,
      role: "admin",
      enabled: true,
      name: (typeof decoded.name === "string" && decoded.name.trim()) || "Administrator",
    } satisfies UserAccess;
    serverCache.set(userAccessCacheKey(decoded.uid), access, USER_ACCESS_TTL_MS);
    return access;
  }

  throw new Error("This account is not authorized for the admin panel.");
}

/**
 * Verifies the request is from an authenticated admin.
 * Accepts either a Bearer token (id token) or the session cookie.
 *
 * Throws {@link InvalidSessionCookieError} when the token is definitively
 * invalid (wrong project, deleted user, expired, revoked).
 * Throws a generic Error for other failures (not authorized, disabled, etc.).
 */
export async function requireAdmin(request: Request) {
  const bearerToken = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const cookieToken = request.headers
    .get("cookie")
    ?.match(new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]+)`))?.[1];

  const token = bearerToken || cookieToken;
  if (!token) throw new Error("Authentication required.");

  let decoded: DecodedIdToken;
  try {
    decoded = bearerToken
      ? await getAdminAuth().verifyIdToken(token)
      : await getAdminAuth().verifySessionCookie(token, true);
  } catch (error) {
    const code = getFirebaseErrorCode(error);
    if (code && INVALID_SESSION_COOKIE_CODES.has(code)) {
      throw new InvalidSessionCookieError(`Session token is invalid (${code}).`, code);
    }
    throw error;
  }

  const access = await getUserAccess(decoded);
  if (!access.enabled) throw new Error("User access is disabled.");

  return { ...decoded, access };
}

/**
 * Verifies a session cookie value (used in server components / layouts).
 *
 * Throws {@link InvalidSessionCookieError} when the cookie is definitively
 * invalid — callers should clear the cookie and redirect to /login.
 * Throws a generic Error for transient or authorization failures.
 */
export async function verifyAdminSessionCookie(cookieValue: string) {
  let decoded: DecodedIdToken;
  try {
    decoded = await getAdminAuth().verifySessionCookie(cookieValue, true);
  } catch (error) {
    const code = getFirebaseErrorCode(error);
    if (code && INVALID_SESSION_COOKIE_CODES.has(code)) {
      // Wrap as typed error so AdminLayout knows to clear the cookie
      throw new InvalidSessionCookieError(
        `Session cookie is invalid (${code}). Clear and re-authenticate.`,
        code
      );
    }
    // Re-throw transient errors (network issues, Firebase Admin SDK timeouts, etc.)
    throw error;
  }

  const access = await getUserAccess(decoded);
  if (!access.enabled) throw new Error("User access is disabled.");
  return { ...decoded, access };
}
