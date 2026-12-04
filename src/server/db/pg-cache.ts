import { eq, lt, sql } from "drizzle-orm";
import { decodeTagged, encodeTagged } from "@/domain/serialization";
import type { Cache } from "@/server/infra/cache";
import type { Database } from "./client";
import { kvCache } from "./schema";

/** PostgreSQL-backed cache (bigint-safe tagged JSON). Expired rows are ignored and swept lazily. */
export class PgCache implements Cache {
  private writes = 0;
  constructor(private readonly db: Database) {}

  async get<T>(key: string): Promise<T | undefined> {
    const [row] = await this.db.select({ value: kvCache.value, expiresAt: kvCache.expiresAt }).from(kvCache).where(eq(kvCache.key, key));
    if (!row || row.expiresAt.getTime() <= Date.now()) return undefined;
    return decodeTagged<T>(row.value);
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const row = { key, value: encodeTagged(value), expiresAt: new Date(Date.now() + ttlSeconds * 1000), updatedAt: new Date() };
    await this.db.insert(kvCache).values(row).onConflictDoUpdate({ target: kvCache.key, set: row });
    if (++this.writes % 500 === 0) await this.sweep();
  }

  async delete(key: string): Promise<void> {
    await this.db.delete(kvCache).where(eq(kvCache.key, key));
  }

  /** Removes expired rows. */
  async sweep(): Promise<number> {
    const r = await this.db.delete(kvCache).where(lt(kvCache.expiresAt, sql`now()`)).returning({ key: kvCache.key });
    return r.length;
  }
}
