import { describe, expect, it } from "vitest";
import { exploreRequestSchema } from "@/server/api/schemas";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { ProviderManager } from "@/server/providers/manager";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { MockProvider } from "@/server/providers/mock/mock-provider";
import { ProviderRegistry } from "@/server/providers/registry";
import { exploreAddress, type ExploreRequest } from "@/server/services/explore-service";

function manager() {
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
}

const req = (over: Partial<ExploreRequest> = {}): ExploreRequest => ({
  address: A.SUSPECT_1,
  direction: "both",
  filters: { includeMempool: true },
  maxTransactions: 50,
  excludeKnownEntities: false,
  ...over,
});
const NOW = 1_780_000_000 + 200 * 86_400;

describe("exploreAddress", () => {
  it("returns matching transactions and counterparties per direction", async () => {
    const r = await exploreAddress(manager(), req({ direction: "outgoing" }), { nowSeconds: NOW });
    expect(r.transactions.map((t) => t.txid)).toEqual([deriveTxid("to-mixer")]);
    expect(r.counterparties.map((c) => [c.address, c.direction]).sort()).toEqual(
      [
        [A.MIXER_1, "outgoing"],
        [A.SUSPECT_3, "outgoing"],
      ].sort(),
    );
    expect(r.stats).toMatchObject({ scanned: 3, matched: 1, reachedEnd: true, truncated: false, rejected: { direction: 2 } });
    expect(r.providers).toEqual(["mock"]);
  });

  it("stops at maxTransactions and reports truncation", async () => {
    const r = await exploreAddress(manager(), req({ maxTransactions: 1 }), { nowSeconds: NOW, limits: { pageSize: 1 } });
    expect(r.transactions).toHaveLength(1);
    expect(r.stats.truncated).toBe(true);
  });

  it("respects the page budget", async () => {
    const r = await exploreAddress(manager(), req(), { nowSeconds: NOW, limits: { pageSize: 1, maxPages: 2 } });
    expect(r.stats.pagesFetched).toBe(2);
    expect(r.stats.truncated).toBe(true);
  });

  it("stops early once pages are older than dateFrom", async () => {
    // SUSPECT_1 history newest-first: mempool, to-mixer (+61d), theft (+60d)
    const r = await exploreAddress(manager(), req({ filters: { includeMempool: false, dateFrom: 1_780_000_000 + 100 * 86_400 } }), {
      nowSeconds: NOW,
      limits: { pageSize: 1 },
    });
    expect(r.transactions).toHaveLength(0);
    expect(r.stats.stoppedAtDateFrom).toBe(true);
    expect(r.stats.pagesFetched).toBe(1);
  });

  it("reports labelled counterparties when excluding known entities", async () => {
    const r = await exploreAddress(manager(), req({ address: A.SUSPECT_3, direction: "outgoing", excludeKnownEntities: true }), { nowSeconds: NOW });
    expect(r.excludedAddresses.map((e) => e.address)).toEqual([A.EXCHANGE_HOT_1]);
    expect(r.excludedAddresses[0].reason).toContain("KestrelExchange.com");
  });
});

describe("exploreRequestSchema", () => {
  it("parses dates and satoshi strings", () => {
    const v = exploreRequestSchema.parse({ address: "x", direction: "incoming", dateFrom: "2026-01-01T00:00:00Z", minAmountSats: "1000" });
    expect(v.dateFrom).toBe(Date.UTC(2026, 0, 1) / 1000);
    expect(v.minAmountSats).toBe(1000n);
    expect(v.maxTransactions).toBe(50);
  });
  it("rejects inverted ranges and fractional sats", () => {
    expect(exploreRequestSchema.safeParse({ address: "x", direction: "both", dateFrom: "2026-02-01T00:00:00Z", dateTo: "2026-01-01T00:00:00Z" }).success).toBe(false);
    expect(exploreRequestSchema.safeParse({ address: "x", direction: "both", minAmountSats: "1.5" }).success).toBe(false);
    expect(exploreRequestSchema.safeParse({ address: "x", direction: "both", maxTransactions: 10_000 }).success).toBe(false);
  });
});

describe("exploreAddress — amount filters per counterparty", () => {
  it("min amount keeps only counterparties whose own amount is in range", async () => {
    // V1 outgoing: theft pays S1 1.8 and S2 0.6999. Min 1 BTC → only S1.
    const r = await exploreAddress(manager(), req({ address: A.VICTIM_1, direction: "outgoing", filters: { includeMempool: true, minAmountSats: 100_000_000n } }), { nowSeconds: NOW });
    expect(r.transactions.map((t) => t.txid)).toEqual([deriveTxid("theft")]);
    expect(r.counterparties.map((c) => c.address)).toEqual([A.SUSPECT_1]);
    expect(r.amountFiltered).toBe(true);
  });

  it("max amount no longer drops a large transaction that has a small in-range edge", async () => {
    // theft total out is 2.4999 BTC; the 0.6999 edge to S2 is within max 0.8.
    const r = await exploreAddress(manager(), req({ address: A.VICTIM_1, direction: "outgoing", filters: { includeMempool: true, maxAmountSats: 80_000_000n } }), { nowSeconds: NOW });
    expect(r.counterparties.map((c) => c.address)).toEqual([A.SUSPECT_2]);
  });

  it("incoming uses each sender's input value; transactions without an in-range sender are dropped", async () => {
    // S1 incoming: theft (V1 2.0, V2 0.5) and mempool-spend (S4 0.9). Min 1 → only V1.
    const r = await exploreAddress(manager(), req({ address: A.SUSPECT_1, direction: "incoming", filters: { includeMempool: true, minAmountSats: 100_000_000n } }), { nowSeconds: NOW });
    expect(r.transactions.map((t) => t.txid)).toEqual([deriveTxid("theft")]);
    expect(r.counterparties.map((c) => c.address)).toEqual([A.VICTIM_1]);
    expect(r.stats.rejected.amount).toBe(1);
  });

  it("without amount bounds all counterparties are reported", async () => {
    const r = await exploreAddress(manager(), req({ address: A.VICTIM_1, direction: "outgoing" }), { nowSeconds: NOW });
    expect(r.counterparties.map((c) => c.address).sort()).toEqual([A.SUSPECT_1, A.SUSPECT_2].sort());
    expect(r.amountFiltered).toBe(false);
  });
});
