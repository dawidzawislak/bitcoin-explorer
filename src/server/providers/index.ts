import "server-only";
import { getConfig } from "@/server/config";
import { MemoryCache, RedisCache, TieredCache } from "@/server/infra/cache";
import { getDb } from "@/server/db/client";
import { PgCache } from "@/server/db/pg-cache";
import { MemoryRateLimiter, RedisRateLimiter } from "@/server/infra/rate-limiter";
import { getRedis } from "@/server/infra/redis";
import { buildProviderManager } from "./factory";
import type { ProviderManager } from "./manager";

const globalForManager = globalThis as unknown as { __bfeProviderManager?: ProviderManager };

/** Process-wide ProviderManager (survives Next.js dev hot reloads). */
export function getProviderManager(): ProviderManager {
  if (!globalForManager.__bfeProviderManager) {
    const config = getConfig();
    const redis = getRedis();
    const db = getDb();
    const primary = redis ? new RedisCache(redis) : new MemoryCache();
    globalForManager.__bfeProviderManager = buildProviderManager(config, {
      // Attribution data (slow, rate-limited) is also persisted in PostgreSQL when available.
      cache: new TieredCache(primary, db ? new PgCache(db) : null, {
        persist: (key) => /^(walletCluster|addressLabels|clusterAddresses):/.test(key),
        persistTtlSeconds: Math.round(config.ATTRIBUTION_CACHE_DAYS * 86_400),
        backfillTtlSeconds: 3_600,
      }),
      rateLimiter: redis ? new RedisRateLimiter(redis) : new MemoryRateLimiter(),
    });
  }
  return globalForManager.__bfeProviderManager;
}

export { ProviderUnavailableError } from "./manager";
export type { ProviderResult, AttemptRecord } from "./manager";
