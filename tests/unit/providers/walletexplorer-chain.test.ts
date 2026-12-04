import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { EsploraProvider } from "@/server/providers/adapters/esplora";
import { WalletExplorerProvider } from "@/server/providers/adapters/walletexplorer";
import { ProviderManager } from "@/server/providers/manager";
import { normalization } from "@/server/providers/normalization";
import { ProviderRegistry } from "@/server/providers/registry";

const fx = (p: string) => readFileSync(join(__dirname, "../../fixtures/walletexplorer", p), "utf8");
const TX = "446af6ac580523b92f181d45b62b02160926de5706565b6f64bc62651033af10";
const ADDR = "3NhWGcJipDfDEPYHxbcpEXJRLiYC9RANmL";
const ctx = () => ({ signal: AbortSignal.timeout(5_000) });

function stub() {
  const calls: { url: string; at: number }[] = [];
  const impl = async (url: string) => {
    calls.push({ url, at: Date.now() });
    if (url.includes("/tx?")) return new Response(fx("tx.json"));
    if (url.includes("/address?")) return new Response(fx("address.json"));
    return new Response("{}", { status: 404 });
  };
  return { impl, calls };
}

describe("WalletExplorer chain-data normalisation (live-recorded fixtures)", () => {
  it("maps /tx: all inputs/outputs, derived fee, no outpoints, lower-bound confirmations", () => {
    const tx = normalization.walletexplorer.normalizeWalletExplorerTx(JSON.parse(fx("tx.json")), 1, "/tx");
    expect(tx.inputs).toHaveLength(7);
    expect(tx.outputs).toHaveLength(26);
    expect(tx.feeSats).toBe(209_644n);
    expect(tx.inputs.every((i) => i.prevTxid === null && i.prevVout === null)).toBe(true);
    expect(tx.outputs[0]).toMatchObject({ address: "14nukj5hjcsahLXj939GQzSwk4XfQRFpeR", valueSats: 500_000_000n, spentByTxid: expect.stringMatching(/^7bcaa076/) });
    expect(tx.confirmations).toBe(978_661 - 507_721 + 1);
    expect(tx.provenance).toMatchObject({ provider: "walletexplorer", indexedToBlock: 978_661 });
    expect(normalization.checkTransaction(tx)).toEqual([]);
  });

  it("maps /address to stats (balance after newest indexed tx; totals unknown)", () => {
    const info = normalization.walletexplorer.normalizeWalletExplorerAddressInfo(JSON.parse(fx("address.json")), ADDR, "mainnet");
    expect(info).toMatchObject({ balanceSats: 119_570_589n, txCount: 7, totalReceivedSats: null, totalSentSats: null, lastSeenAt: 1793882988 });
  });

  it("not found → not_found", () => {
    expect(() => normalization.walletexplorer.normalizeWalletExplorerTx({ found: false }, 1)).toThrow(/not_found/);
    expect(() => normalization.walletexplorer.normalizeWalletExplorerAddressInfo({ found: false }, ADDR, "mainnet")).toThrow(/not_found/);
  });
});

describe("WalletExplorerProvider chain data", () => {
  it("pages address history with a small detail budget per page", async () => {
    const { impl, calls } = stub();
    const p = new WalletExplorerProvider({ baseUrl: "https://www.walletexplorer.com/api/1", fetchImpl: impl, txDetailsPerPage: 2 });
    const page = await p.getAddressTransactions(ADDR, { limit: 25 }, ctx());
    expect(page.transactions).toHaveLength(2);
    expect(page.nextCursor).toBe("2");
    expect(page.totalCount).toBe(7);
    expect(calls.map((c) => c.url.split("?")[0].split("/").pop())).toEqual(["address", "tx", "tx"]);
    expect(calls[0].url).toContain("from=0&count=100");
    const page3 = await p.getAddressTransactions(ADDR, { cursor: "2", limit: 25 }, ctx());
    expect(page3.nextCursor).toBe("3"); // fixture has 3 listed txs; total 7 keeps paging honest
  });

  it("spaces requests by the configured interval", async () => {
    const { impl, calls } = stub();
    const p = new WalletExplorerProvider({ baseUrl: "https://x/api/1", fetchImpl: impl, minRequestIntervalMs: 60, txDetailsPerPage: 2 });
    await p.getAddressTransactions(ADDR, {}, ctx());
    const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
    expect(gaps.every((g) => g >= 55)).toBe(true);
  });

  it("is used as a fallback when Esplora fails", async () => {
    const { impl } = stub();
    const we = new WalletExplorerProvider({ baseUrl: "https://x/api/1", fetchImpl: impl });
    const es = new EsploraProvider({ id: "esplora@blockstream.info", baseUrl: "https://e", network: "mainnet", fetchImpl: async () => new Response("", { status: 429 }) });
    const registry = new ProviderRegistry()
      .register({ provider: es, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } })
      .register({ provider: we, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
    const order = ["esplora@blockstream.info", "walletexplorer"] as const;
    const m = new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
      priorities: { addressInfo: [...order], addressTransactions: [...order], transaction: [...order], walletCluster: [], clusterAddresses: [], addressLabels: [] },
      timeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      rateLimitMaxWaitMs: 10,
      circuit: { failureThreshold: 3, resetTimeoutMs: 1000 },
    });
    const r = await m.getTransaction(TX);
    expect(r.provenance).toMatchObject({ provider: "walletexplorer", fallbackFrom: ["esplora@blockstream.info"], indexedToBlock: 978_661 });
  });
});
