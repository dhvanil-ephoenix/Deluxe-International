import "server-only";

import type { UserRecord } from "firebase-admin/auth";
import type { DocumentData } from "firebase-admin/firestore";
import { serverCache } from "@/lib/server-cache";

const USERS_CACHE_TTL_MS = 30_000;
const AUTH_USERS_KEY = "admin-users:auth";
const FIRESTORE_USERS_KEY = "admin-users:profiles";

export function getCachedAuthUsers() { return serverCache.get<UserRecord[]>(AUTH_USERS_KEY); }
export function setCachedAuthUsers(users: UserRecord[]) { serverCache.set(AUTH_USERS_KEY, users, USERS_CACHE_TTL_MS); }
export function getCachedUserProfiles() { return serverCache.get<Map<string, DocumentData>>(FIRESTORE_USERS_KEY); }
export function setCachedUserProfiles(profiles: Map<string, DocumentData>) { serverCache.set(FIRESTORE_USERS_KEY, profiles, USERS_CACHE_TTL_MS); }
export function invalidateUsersCache() {
  serverCache.delete(AUTH_USERS_KEY);
  serverCache.delete(FIRESTORE_USERS_KEY);
}
