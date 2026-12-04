import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { PgCache } from "@/server/db/pg-cache";
import * as schema from "@/server/db/schema";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PgCache (PostgreSQL)", () => {
  const pool = new Pool({ connectionString: url });
  const cache = new PgCache(drizzle(pool, { schema }));
  afterAll(async () => {
    await cache.delete("test:pgcache:a");
    await cache.delete("test:pgcache:exp");
    await pool.end();
  });

  it("stores bigint-safe values with TTL and upserts", async () => {
    await cache.set("test:pgcache:a", { v: 2_100_000_000_000_000n, s: "x" }, 60);
    expect(await cache.get("test:pgcache:a")).toEqual({ v: 2_100_000_000_000_000n, s: "x" });
    await cache.set("test:pgcache:a", { v: 1n }, 60);
    expect(await cache.get("test:pgcache:a")).toEqual({ v: 1n });
  });

  it("ignores and sweeps expired rows", async () => {
    await cache.set("test:pgcache:exp", 1, 1);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await cache.get("test:pgcache:exp")).toBeUndefined();
    expect(await cache.sweep()).toBeGreaterThanOrEqual(1);
  });
});
