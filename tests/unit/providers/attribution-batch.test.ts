import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MemoryCache, TieredCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { WalletExplorerProvider } from "@/server/providers/adapters/walletexplorer";
import { ProviderManager } from "@/server/providers/manager";
import { normalization } from "@/server/providers/normalization";
import { ProviderRegistry } from "@/server/providers/registry";

const BATCH = readFileSync(join(__dirname, "../../fixtures/walletexplorer/addresses-lookup.json"), "utf8");
const BITSTAMP = "3NhWGcJipDfDEPYHxbcpEXJRLiYC9RANmL";
const GENESIS = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const NO_WALLET = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const ctx = () => ({ signal: AbortSignal.timeout(5_000) });

describe("WalletExplorer batch lookup (live-recorded fixture)", () => {
  it("normalises to the same results as single lookups, incl. absent addresses", () => {
    const m = normalization.walletexplorer.normalizeWalletExplorerBatch(JSON.parse(BATCH), [BITSTAMP, GENESIS, NO_WALLET], 1, "/addresses-lookup");
    expect(m.get(BITSTAMP)!.walletCluster?.cluster).toMatchObject({ id: "walletexplorer:00000e7158503ed8", label: "Bitstamp.net" });
    expect(m.get(BITSTAMP)!.addressLabels.map((l) => [l.name, l.category])).toEqual([["Bitstamp.net", "exchange"]]);
    expect(m.get(GENESIS)!.walletCluster?.cluster.label).toBeNull();
    expect(m.get(GENESIS)!.addressLabels).toEqual([]);
    expect(m.get(NO_WALLET)).toEqual({ walletCluster: null, addressLabels: [] });
  });

  it("chunks requests by 100 addresses", async () => {
    const urls: string[] = [];
    const p = new WalletExplorerProvider({
      baseUrl: "https://x/api/1",
      fetchImpl: async (u) => {
        urls.push(u);
        return new Response(BATCH);
      },
    });
    const many = Array.from({ length: 150 }, (_, i) => (i === 0 ? BITSTAMP : `${GENESIS}${i}`));
    const r = await p.getAttributionBatch(many, ctx());
    expect(urls).toHaveLength(2);
    expect(new URL(urls[0]).searchParams.get("addresses")!.split(",")).toHaveLength(100);
    expect(r.size).toBe(150);
  });
});

describe("ProviderManager.prefetchAttribution", () => {
  function setup(cache = new MemoryCache()) {
    const calls = { batch: 0, single: 0 };
    const p = new WalletExplorerProvider({
      baseUrl: "https://x/api/1",
      fetchImpl: async (u) => {
        if (u.includes("/addresses-lookup")) calls.batch++;
        else calls.single++;
        return new Response(u.includes("/addresses-lookup") ? BATCH : JSON.stringify({ found: false }));
      },
    });
    const registry = new ProviderRegistry().register({ provider: p, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
    const we = ["walletexplorer" as const];
    const m = new ProviderManager(registry, cache, new MemoryRateLimiter(), {
      priorities: { addressInfo: [], addressTransactions: [], transaction: [], walletCluster: we, clusterAddresses: we, addressLabels: we },
      timeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      rateLimitMaxWaitMs: 10,
      circuit: { failureThreshold: 3, resetTimeoutMs: 1000 },
    });
    return { m, calls };
  }

  it("one batch request, then single-address calls are cache hits", async () => {
    const { m, calls } = setup();
    const r = await m.prefetchAttribution([BITSTAMP, GENESIS, NO_WALLET]);
    expect(r).toMatchObject({ requested: 3, fetched: 3, alreadyCached: 0 });
    const c = await m.getWalletClusters(BITSTAMP);
    const l = await m.getAddressLabels(BITSTAMP);
    const none = await m.getWalletClusters(NO_WALLET);
    expect(c.assignments[0].cluster.label).toBe("Bitstamp.net");
    expect(c.assignments[0].provenance.cached).toBe(true);
    expect(l.labels[0].name).toBe("Bitstamp.net");
    expect(none.assignments).toEqual([]);
    expect(calls).toEqual({ batch: 1, single: 0 });
  });

  it("skips addresses already cached", async () => {
    const { m, calls } = setup();
    await m.prefetchAttribution([BITSTAMP]);
    const r = await m.prefetchAttribution([BITSTAMP, GENESIS]);
    expect(r).toMatchObject({ alreadyCached: 1, fetched: 1 });
    expect(calls.batch).toBe(2);
  });

  it("persistent tier survives a cold primary cache (restart)", async () => {
    const persistent = new MemoryCache();
    const tier = () => new TieredCache(new MemoryCache(), persistent, { persist: (k) => k.startsWith("walletCluster:") || k.startsWith("addressLabels:"), persistTtlSeconds: 7 * 86400, backfillTtlSeconds: 3600 });
    const first = setup(tier() as unknown as MemoryCache);
    await first.m.prefetchAttribution([BITSTAMP]);
    const second = setup(tier() as unknown as MemoryCache); // fresh process: empty primary
    const r = await second.m.prefetchAttribution([BITSTAMP]);
    expect(r.alreadyCached).toBe(1);
    expect(second.calls).toEqual({ batch: 0, single: 0 });
  });
});

describe("TieredCache", () => {
  it("persists only selected keys, with the longer TTL, and backfills the primary", async () => {
    const primary = new MemoryCache();
    const secondary = new MemoryCache();
    const setSpy = vi.spyOn(secondary, "set");
    const t = new TieredCache(primary, secondary, { persist: (k) => k.startsWith("keep:"), persistTtlSeconds: 1000, backfillTtlSeconds: 60 });
    await t.set("keep:a", 1, 10);
    await t.set("drop:b", 2, 10);
    expect(setSpy.mock.calls.map((c) => [c[0], c[2]])).toEqual([["keep:a", 1000]]);
    await primary.delete("keep:a");
    expect(await t.get("keep:a")).toBe(1);
    expect(await primary.get("keep:a")).toBe(1); // backfilled
    await primary.delete("drop:b");
    expect(await t.get("drop:b")).toBeUndefined();
  });
});
