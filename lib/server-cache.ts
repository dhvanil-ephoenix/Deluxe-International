import "server-only";

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

export type CacheLookup<T> = {
  value: T;
  stale: boolean;
};

/**
 * ServerCache
 * In-memory TTL cache for expensive non-transactional calculations or static reference data.
 * NOTE: Never cache mutable inventory balance or transactional ledger data here without an explicit invalidation strategy.
 */
class ServerCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private inFlight = new Map<string, Promise<unknown>>();

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.freshUntil) {
      if (Date.now() > entry.staleUntil) {
        this.store.delete(key);
      } else {
        return undefined;
      }
      return undefined;
    }
    return entry.value as T;
  }

  getWithStale<T>(key: string): CacheLookup<T> | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    const now = Date.now();
    if (now > entry.staleUntil) {
      this.store.delete(key);
      return undefined;
    }
    return { value: entry.value as T, stale: now > entry.freshUntil };
  }

  async getOrSet<T>(key: string, loader: () => Promise<T>, ttlMs: number, staleTtlMs = ttlMs): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;

    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;

    const request = loader()
      .then((value) => {
        this.set(key, value, ttlMs, staleTtlMs);
        return value;
      })
      .finally(() => this.inFlight.delete(key));

    this.inFlight.set(key, request);
    return request;
  }

  set<T>(key: string, value: T, ttlMs: number, staleTtlMs = ttlMs): void {
    if (ttlMs <= 0) return;
    const now = Date.now();
    this.store.set(key, {
      value,
      freshUntil: now + ttlMs,
      staleUntil: now + Math.max(ttlMs, staleTtlMs),
    });
  }

  delete(key: string): boolean {
    this.inFlight.delete(key);
    return this.store.delete(key);
  }

  deleteByPrefix(prefix: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
    for (const key of this.inFlight.keys()) {
      if (key.startsWith(prefix)) this.inFlight.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }
}

export const serverCache = new ServerCache();
