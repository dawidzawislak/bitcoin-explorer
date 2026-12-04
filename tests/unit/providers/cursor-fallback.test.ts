import { describe, expect, it } from "vitest";
import type { AddressTransactionsPage, BitcoinTransaction } from "@/domain/models";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { ProviderManager } from "@/server/providers/manager";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";
import { ProviderRegistry } from "@/server/providers/registry";
import { type BitcoinDataProvider, capabilities, ProviderError } from "@/server/providers/types";

const txs = buildFixtureTransactions(1);

/** Paged fake provider: 2 txs per page, cursor = page index (provider-specific). */
function paged(id: BitcoinDataProvider["id"], behaviour: { failOnCursor?: boolean } = {}) {
  const calls: (string | null | undefined)[] = [];
  const p: BitcoinDataProvider & { calls: typeof calls } = {
    id,
    displayName: id,
    capabilities: capabilities(["addressTransactions"]),
    calls,
    async getAddressTransactions(address, options): Promise<AddressTransactionsPage> {
      calls.push(options.cursor);
      if (behaviour.failOnCursor && options.cursor) throw new ProviderError(id, "unavailable", "down");
      const page = Number(options.cursor ?? 0);
      const slice: BitcoinTransaction[] = txs.slice(page * 2, page * 2 + 2);
      return { address, transactions: slice, nextCursor: page * 2 + 2 < txs.length ? String(page + 1) : null, totalCount: txs.length };
    },
    async healthCheck() {
      return { ok: true };
    },
  };
  return p;
}

function manager(providers: BitcoinDataProvider[], rateLimit = { ratePerSecond: 1000, burst: 1000 }, rateLimitMaxWaitMs = 10) {
  const registry = new ProviderRegistry();
  for (const p of providers) registry.register({ provider: p, enabled: true, rateLimit });
  const order = providers.map((p) => p.id);
  return new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
    priorities: { addressInfo: [], addressTransactions: order, transaction: [], walletCluster: [], clusterAddresses: [], addressLabels: [] },
    timeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    rateLimitMaxWaitMs,
    circuit: { failureThreshold: 5, resetTimeoutMs: 1000 },
  });
}

describe("pagination cursor fallback", () => {
  it("when the cursor's provider fails, another provider restarts history instead of refusing", async () => {
    const tv = paged("tokenview", { failOnCursor: true });
    const bc = paged("blockchair");
    const m = manager([tv, bc]);
    const r = await m.getAddressTransactions("a", { cursor: "tokenview:1" });
    expect(r.provenance.provider).toBe("blockchair");
    expect(bc.calls).toEqual([null]); // restarted from the beginning
    expect(r.data.restartedFrom).toBe("tokenview");
    expect(r.data.nextCursor).toBe("blockchair:1");
  });

  it("tries cursor-compatible providers first (no ping-pong between providers)", async () => {
    const tv = paged("tokenview");
    const es1 = paged("esplora@a", { failOnCursor: true });
    const es2 = paged("esplora@b");
    const m = manager([tv, es1, es2]);
    const r = await m.getAddressTransactions("a", { cursor: "esplora@a:1" });
    expect(r.provenance.provider).toBe("esplora@b");
    expect(es2.calls).toEqual(["1"]); // continued, not restarted
    expect(tv.calls).toEqual([]);
    expect(r.data.restartedFrom).toBeUndefined();
  });
});

describe("rate-limit wait for background work", () => {
  it("a call with a longer rate-limit wait queues instead of being skipped", async () => {
    const tv = paged("tokenview");
    const m = manager([tv], { ratePerSecond: 20, burst: 1 }, 5);
    await m.getAddressTransactions("a", {}); // consumes the only token
    const skipped = await m.getAddressTransactions("b", {}).catch((e) => e);
    expect(skipped.attempts?.[0]).toMatchObject({ outcome: "skipped", errorKind: "rate_limited" });
    const waited = await m.getAddressTransactions("c", {}, undefined, { rateLimitWaitMs: 2_000 });
    expect(waited.provenance.provider).toBe("tokenview");
  });
});

describe("exploration survives a provider failing mid-pagination", () => {
  it("restarts on the fallback provider, dedupes by txid and counts the restart", async () => {
    const { exploreAddress } = await import("@/server/services/explore-service");
    // Every fixture tx is "related" to nobody in particular, so query an address present in many: use
    // a fake address and a filter-free "both" request over a provider that lists all fixture txs.
    const tv = paged("tokenview", { failOnCursor: true }); // page 1 ok, page 2 fails
    const bc = paged("blockchair");
    const m = manager([tv, bc]);
    const seen: string[] = [];
    const r = await exploreAddress(
      {
        getAddressTransactions: async (a, o, s, c) => {
          const page = await m.getAddressTransactions(a, o, s, c);
          seen.push(...page.data.transactions.map((t) => t.txid));
          return page;
        },
        getAddressLabels: async () => ({ labels: [], attempts: [] }),
      },
      { address: "x", direction: "both", filters: { includeMempool: true }, maxTransactions: 100, excludeKnownEntities: false },
      { limits: { pageSize: 2, maxPages: 20 } },
    );
    expect(r.stats.historyRestarts).toBe(1);
    expect(seen.length).toBeGreaterThan(new Set(seen).size); // the restart re-read page 1…
    expect(r.stats.scanned).toBe(new Set(seen).size); // …but each tx was scanned once
    expect(r.stats.reachedEnd).toBe(true);
  });
});
