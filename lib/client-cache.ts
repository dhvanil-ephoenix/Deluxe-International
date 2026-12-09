"use client";

type CacheEntry<T> = { value: T; freshUntil: number; staleUntil: number };

const entries = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const pageState = new Map<string, unknown>();

export function readClientCache<T>(key: string): { value: T; stale: boolean } | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  const now = Date.now();
  if (now > entry.staleUntil) {
    entries.delete(key);
    return undefined;
  }
  return { value: entry.value as T, stale: now > entry.freshUntil };
}

export function writeClientCache<T>(key: string, value: T, ttlMs: number, staleTtlMs = ttlMs): void {
  const now = Date.now();
  entries.set(key, { value, freshUntil: now + ttlMs, staleUntil: now + Math.max(ttlMs, staleTtlMs) });
}

export function getOrFetchClient<T>(key: string, loader: () => Promise<T>, ttlMs: number, staleTtlMs = ttlMs): Promise<T> {
  const cached = readClientCache<T>(key);
  if (cached && !cached.stale) return Promise.resolve(cached.value);
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const request = loader().then((value) => {
    writeClientCache(key, value, ttlMs, staleTtlMs);
    return value;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

export function refreshClientCache<T>(key: string, loader: () => Promise<T>, ttlMs: number, staleTtlMs = ttlMs): Promise<T> {
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const request = loader().then((value) => {
    writeClientCache(key, value, ttlMs, staleTtlMs);
    return value;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

export function invalidateClientCache(prefix: string): void {
  for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
  for (const key of inFlight.keys()) if (key.startsWith(prefix)) inFlight.delete(key);
}

export function readPageState<T>(key: string): T | undefined { return pageState.get(key) as T | undefined; }
export function writePageState<T>(key: string, value: T): void { pageState.set(key, value); }
export function clearPageState(prefix: string): void { for (const key of pageState.keys()) if (key.startsWith(prefix)) pageState.delete(key); }
