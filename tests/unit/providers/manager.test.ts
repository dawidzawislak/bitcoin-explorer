import { describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "@/domain/models";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { ProviderManager, ProviderUnavailableError } from "@/server/providers/manager";
import { MockProvider } from "@/server/providers/mock/mock-provider";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { ProviderRegistry } from "@/server/providers/registry";
import { type BitcoinDataProvider, capabilities, ProviderError, type ProviderErrorKind } from "@/server/providers/types";

const info = (address: string): AddressInfo => ({
  address,
  network: "mainnet",
  balanceSats: 1n,
  totalReceivedSats: 1n,
  totalSentSats: 0n,
  txCount: 1,
  mempoolBalanceDeltaSats: null,
  firstSeenAt: null,
  lastSeenAt: null,
});

/** Scriptable fake provider. */
function fake(id: "tokenview" | "esplora" | "blockchair", behaviour: () => Promise<AddressInfo>): BitcoinDataProvider & { calls: number } {
  const p = {
    id,
    displayName: id,
    capabilities: capabilities(["addressInfo"]),
    calls: 0,
    async getAddressInfo() {
      p.calls++;
      return behaviour();
    },
    async healthCheck() {
      return { ok: true };
    },
  };
  return p;
}

const failing = (id: "tokenview" | "esplora" | "blockchair", kind: ProviderErrorKind) => () => Promise.reject(new ProviderError(id, kind, "boom"));

function manager(providers: BitcoinDataProvider[], overrides: Partial<ConstructorParameters<typeof ProviderManager>[3]> = {}) {
  const registry = new ProviderRegistry();
  for (const p of providers) registry.register({ provider: p, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
  const order = providers.map((p) => p.id);
  return new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
    priorities: {
      addressInfo: order,
      addressTransactions: order,
      transaction: order,
      walletCluster: order,
      clusterAddresses: order,
      addressLabels: order,
    },
    timeoutMs: 200,
    maxRetries: 1,
    retryBaseDelayMs: 1,
    rateLimitMaxWaitMs: 10,
    circuit: { failureThreshold: 2, resetTimeoutMs: 60_000 },
    ...overrides,
  });
}

describe("ProviderManager fallback", () => {
  it("uses the first provider when healthy", async () => {
    const tv = fake("tokenview", async () => info("a"));
    const es = fake("esplora", async () => info("a"));
    const r = await manager([tv, es]).getAddressInfo("a");
    expect(r.provenance.provider).toBe("tokenview");
    expect(es.calls).toBe(0);
  });

  it("falls back on failure and records provenance + attempts", async () => {
    const tv = fake("tokenview", failing("tokenview", "unavailable"));
    const es = fake("esplora", async () => info("a"));
    const r = await manager([tv, es]).getAddressInfo("a");
    expect(r.provenance.provider).toBe("esplora");
    expect(r.provenance.fallbackFrom).toEqual(["tokenview"]);
    expect(r.attempts.map((a) => [a.provider, a.outcome])).toEqual([
      ["tokenview", "error"],
      ["esplora", "success"],
    ]);
    expect(tv.calls).toBe(2); // 1 retry for retryable error
  });

  it("does not retry non-retryable errors", async () => {
    const tv = fake("tokenview", failing("tokenview", "unauthorized"));
    const es = fake("esplora", async () => info("a"));
    await manager([tv, es]).getAddressInfo("a");
    expect(tv.calls).toBe(1);
  });

  it("times out slow providers and falls back", async () => {
    const tv = fake("tokenview", async () => info("a"));
    const es = fake("esplora", async () => info("a"));
    const slowAware: BitcoinDataProvider = {
      ...tv,
      getAddressInfo: (_a, ctx) =>
        new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve(info("a")), 1_000);
          ctx.signal.addEventListener("abort", () => {
            clearTimeout(t);
            reject(ctx.signal.reason);
          });
        }),
    };
    const m2 = manager([slowAware, es], { maxRetries: 0, timeoutMs: 30 });
    const r = await m2.getAddressInfo("a");
    expect(r.provenance.provider).toBe("esplora");
    expect(r.attempts[0].errorKind).toBe("timeout");
  });

  it("throws ProviderUnavailableError with notFound when all providers say not_found", async () => {
    const tv = fake("tokenview", failing("tokenview", "not_found"));
    const es = fake("esplora", failing("esplora", "not_found"));
    const err = await manager([tv, es]).getAddressInfo("a").catch((e) => e);
    expect(err).toBeInstanceOf(ProviderUnavailableError);
    expect(err.notFound).toBe(true);
  });

  it("wraps unexpected adapter exceptions as bad_response", async () => {
    const tv = fake("tokenview", () => Promise.reject(new TypeError("x is undefined")));
    const es = fake("esplora", async () => info("a"));
    const r = await manager([tv, es]).getAddressInfo("a");
    expect(r.attempts[0].errorKind).toBe("bad_response");
  });
});

describe("ProviderManager circuit breaker", () => {
  it("opens after threshold failures and skips the provider", async () => {
    const tv = fake("tokenview", failing("tokenview", "unavailable"));
    const es = fake("esplora", async () => info("a"));
    const m = manager([tv, es], { maxRetries: 0, cacheTtl: { addressInfo: 0, addressTransactions: 0, confirmedTransaction: 0, shallowTransaction: 0, mempoolTransaction: 0, cluster: 0, labels: 0, reorgSafetyDepth: 6 } });
    await m.getAddressInfo("a");
    await m.getAddressInfo("b");
    expect(m.getHealth().find((h) => h.provider === "tokenview")!.circuit).toBe("open");
    const r = await m.getAddressInfo("c");
    expect(tv.calls).toBe(2);
    expect(r.attempts[0]).toMatchObject({ provider: "tokenview", outcome: "skipped", errorKind: "circuit_open" });
  });

  it("not_found does not trip the breaker", async () => {
    const tv = fake("tokenview", failing("tokenview", "not_found"));
    const m = manager([tv], { maxRetries: 0 });
    for (const a of ["a", "b", "c"]) await m.getAddressInfo(a).catch(() => undefined);
    expect(m.getHealth()[0].circuit).toBe("closed");
  });
});

describe("ProviderManager caching & rate limiting", () => {
  it("serves repeated requests from cache with cached provenance", async () => {
    const tv = fake("tokenview", async () => info("a"));
    const m = manager([tv]);
    await m.getAddressInfo("a");
    const r = await m.getAddressInfo("a");
    expect(tv.calls).toBe(1);
    expect(r.provenance.cached).toBe(true);
    expect(r.provenance.provider).toBe("tokenview");
  });

  it("moves to the next provider when the local rate budget is exhausted", async () => {
    const tv = fake("tokenview", async () => info("a"));
    const es = fake("esplora", async () => info("a"));
    const registry = new ProviderRegistry()
      .register({ provider: tv, enabled: true, rateLimit: { ratePerSecond: 0.001, burst: 1 } })
      .register({ provider: es, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
    const order = ["tokenview", "esplora"] as const;
    const m = new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
      priorities: { addressInfo: [...order], addressTransactions: [], transaction: [], walletCluster: [], clusterAddresses: [], addressLabels: [] },
      timeoutMs: 100,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      rateLimitMaxWaitMs: 5,
      circuit: { failureThreshold: 5, resetTimeoutMs: 1000 },
    });
    await m.getAddressInfo("a");
    const r = await m.getAddressInfo("b");
    expect(r.provenance.provider).toBe("esplora");
    expect(r.attempts[0]).toMatchObject({ outcome: "skipped", errorKind: "rate_limited" });
  });

  it("respects capability flags and disabled providers", async () => {
    const registry = new ProviderRegistry().register({ provider: new MockProvider(), enabled: false, rateLimit: { ratePerSecond: 10, burst: 10 } });
    expect(registry.forCapability("transaction", ["mock"])).toHaveLength(0);
  });
});

describe("ProviderManager with MockProvider", () => {
  const mgr = () => {
    const registry = new ProviderRegistry().register({ provider: new MockProvider(), enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
    const all = ["mock" as const];
    return new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
      priorities: { addressInfo: all, addressTransactions: all, transaction: all, walletCluster: all, clusterAddresses: all, addressLabels: all },
      timeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      rateLimitMaxWaitMs: 10,
      circuit: { failureThreshold: 3, resetTimeoutMs: 1000 },
    });
  };

  it("prefixes pagination cursors with the provider id and pins follow-up pages", async () => {
    const mm = mgr();
    const p1 = await mm.getAddressTransactions(A.SUSPECT_1, { limit: 2 });
    expect(p1.data.transactions).toHaveLength(2);
    expect(p1.data.nextCursor).toBe("mock:2");
    const p2 = await mm.getAddressTransactions(A.SUSPECT_1, { limit: 2, cursor: p1.data.nextCursor });
    expect(p2.data.transactions.map((t) => t.txid)).not.toContain(p1.data.transactions[0].txid);
  });

  it("returns cluster assignments and labels with provenance", async () => {
    const mm = mgr();
    const { assignments } = await mm.getWalletClusters(A.EXCHANGE_HOT_1);
    expect(assignments).toHaveLength(1);
    expect(assignments[0].cluster).toMatchObject({ label: "KestrelExchange.com", origin: "provider-reported" });
    const { labels } = await mm.getAddressLabels(A.EXCHANGE_HOT_1);
    expect(labels[0]).toMatchObject({ category: "exchange", verifiedAt: null });
    const page = await mm.getClusterAddresses(assignments[0].cluster.id);
    expect(page.data!.addresses.map((a) => a.address)).toContain(A.EXCHANGE_DEPOSIT);
  });

  it("returns empty assignments for unclustered addresses", async () => {
    const { assignments } = await mgr().getWalletClusters(A.SUSPECT_1);
    expect(assignments).toEqual([]);
  });

  it("caches mempool transactions briefly and deep-confirmed ones long", async () => {
    const mm = mgr();
    const spy = vi.spyOn(MemoryCache.prototype, "set");
    await mm.getTransaction(deriveTxid("mempool-spend"));
    await mm.getTransaction(deriveTxid("theft"));
    const ttls = spy.mock.calls.map((c) => c[2]);
    expect(ttls[0]).toBe(30);
    expect(ttls[1]).toBe(7 * 24 * 3600);
    spy.mockRestore();
  });

  it("not found tx → notFound error", async () => {
    const err = await mgr().getTransaction("00".repeat(32)).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderUnavailableError);
    expect(err.notFound).toBe(true);
  });
});


describe("ProviderManager circuit breakers per capability group", () => {
  it("chain-data failures do not open the breaker for attribution calls", async () => {
    const p: BitcoinDataProvider = {
      id: "walletexplorer",
      displayName: "WE",
      capabilities: capabilities(["transaction", "addressLabels"]),
      getTransaction: () => Promise.reject(new ProviderError("walletexplorer", "timeout", "slow")),
      getAddressLabels: async () => [],
      healthCheck: async () => ({ ok: true }),
    };
    const registry = new ProviderRegistry().register({ provider: p, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
    const we = ["walletexplorer" as const];
    const m = new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
      priorities: { addressInfo: [], addressTransactions: [], transaction: we, walletCluster: [], clusterAddresses: [], addressLabels: we },
      timeoutMs: 100,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      rateLimitMaxWaitMs: 10,
      circuit: { failureThreshold: 1, resetTimeoutMs: 60_000 },
    });
    await m.getTransaction("a").catch(() => undefined);
    expect(m.getHealth()[0].circuit).toBe("open"); // worst group shown
    const r = await m.getAddressLabels("addr");
    expect(r.attempts[0].outcome).toBe("success");
  });
});
