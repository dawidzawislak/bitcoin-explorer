import type { Redis } from "ioredis";
import { decodeTagged, encodeTagged } from "@/domain/serialization";

/** Key/value cache with TTL. Values may contain bigint (lossless tagged encoding). */
export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Bounded in-memory cache (insertion-order eviction). For dev/tests or when Redis is absent. */
export class MemoryCache implements Cache {
  private readonly store = new Map<string, { value: string; expiresAt: number }>();
  constructor(
    private readonly maxEntries = 5_000,
    private readonly now: () => number = Date.now,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return decodeTagged<T>(hit.value);
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    this.store.delete(key);
    this.store.set(key, { value: encodeTagged(value), expiresAt: this.now() + ttlSeconds * 1000 });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export class RedisCache implements Cache {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bfe:cache:",
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(this.prefix + key);
      return raw === null ? undefined : decodeTagged<T>(raw);
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    try {
      await this.redis.set(this.prefix + key, encodeTagged(value), "EX", Math.ceil(ttlSeconds));
    } catch {
      // Redis is optional; cache writes must not fail provider requests.
    }
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(this.prefix + key).catch(() => undefined);
  }
}

/** Never caches. */
export class NoopCache implements Cache {
  async get<T>(): Promise<T | undefined> {
    return undefined;
  }
  async set(): Promise<void> {}
  async delete(): Promise<void> {}
}

/**
 * Two-tier cache: a fast primary (memory/Redis) and an optional persistent secondary
 * (PostgreSQL) for selected keys. Secondary hits are copied back into the primary.
 */
export class TieredCache implements Cache {
  constructor(
    private readonly primary: Cache,
    private readonly secondary: Cache | null,
    private readonly options: {
      /** Which keys also go to the secondary tier. */
      persist: (key: string) => boolean;
      /** TTL (s) used in the secondary tier for persisted keys. */
      persistTtlSeconds: number;
      /** TTL (s) when copying a secondary hit back into the primary tier. */
      backfillTtlSeconds: number;
    },
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const hit = await this.primary.get<T>(key);
    if (hit !== undefined || !this.secondary || !this.options.persist(key)) return hit;
    const persisted = await this.secondary.get<T>(key).catch(() => undefined);
    if (persisted !== undefined) await this.primary.set(key, persisted, this.options.backfillTtlSeconds).catch(() => undefined);
    return persisted;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.primary.set(key, value, ttlSeconds);
    if (this.secondary && this.options.persist(key)) {
      await this.secondary.set(key, value, Math.max(ttlSeconds, this.options.persistTtlSeconds)).catch(() => undefined);
    }
  }

  async delete(key: string): Promise<void> {
    await this.primary.delete(key);
    if (this.secondary) await this.secondary.delete(key).catch(() => undefined);
  }
}
