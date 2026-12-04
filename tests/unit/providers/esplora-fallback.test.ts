import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { EsploraProvider } from "@/server/providers/adapters/esplora";
import { parseCursor, ProviderManager, sameCursorFamily } from "@/server/providers/manager";
import { ProviderRegistry } from "@/server/providers/registry";

const txJson = readFileSync(join(__dirname, "../../fixtures/esplora/tx.json"), "utf8");

/** Two Esplora servers: `down` returns 503 for everything, `up` serves the fixture. */
function setup(firstDown: boolean) {
  const calls: string[] = [];
  const fetchFor = (host: string, down: boolean) => async (url: string) => {
    calls.push(url);
    if (down) return new Response("", { status: 503 });
    if (url.endsWith("/blocks/tip/height")) return new Response("978700");
    if (url.includes("/tx/")) return new Response(txJson);
    if (url.includes("/txs")) return new Response(`[${txJson}]`);
    return new Response("not found", { status: 404 });
  };
  const a = new EsploraProvider({ id: "esplora@blockstream.info", baseUrl: "https://blockstream.info/api", network: "mainnet", fetchImpl: fetchFor("a", firstDown) });
  const b = new EsploraProvider({ id: "esplora@mempool.space", baseUrl: "https://mempool.space/api", network: "mainnet", fetchImpl: fetchFor("b", false) });
  const registry = new ProviderRegistry()
    .register({ provider: a, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } })
    .register({ provider: b, enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
  const order = ["esplora@blockstream.info", "esplora@mempool.space"] as const;
  const m = new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
    priorities: { addressInfo: [...order], addressTransactions: [...order], transaction: [...order], walletCluster: [], clusterAddresses: [], addressLabels: [] },
    timeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    rateLimitMaxWaitMs: 10,
    circuit: { failureThreshold: 3, resetTimeoutMs: 1000 },
  });
  return { m, calls };
}

describe("multiple Esplora servers", () => {
  it("falls back to the next Esplora server and attributes provenance to it", async () => {
    const { m } = setup(true);
    const r = await m.getTransaction("c1b5f4a1e0d9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3");
    expect(r.provenance.provider).toBe("esplora@mempool.space");
    expect(r.provenance.fallbackFrom).toEqual(["esplora@blockstream.info"]);
    expect(r.data.provider).toBe("esplora@mempool.space");
  });

  it("uses the first server when healthy", async () => {
    const { m, calls } = setup(false);
    const r = await m.getTransaction("c1b5f4a1e0d9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3");
    expect(r.provenance.provider).toBe("esplora@blockstream.info");
    expect(calls.every((c) => c.startsWith("https://blockstream.info"))).toBe(true);
  });

  it("a cursor from one Esplora server can be continued on another", async () => {
    const { m, calls } = setup(true);
    const r = await m.getAddressTransactions("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", { cursor: "esplora@blockstream.info:abc" });
    expect(r.provenance.provider).toBe("esplora@mempool.space");
    expect(calls.some((c) => c === "https://mempool.space/api/address/bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4/txs/chain/abc")).toBe(true);
  });

  it("cursor helpers", () => {
    expect(parseCursor("esplora@localhost:3002:deadbeef")).toEqual({ provider: "esplora@localhost:3002", cursor: "deadbeef" });
    expect(parseCursor("tokenview:3")).toEqual({ provider: "tokenview", cursor: "3" });
    expect(sameCursorFamily("esplora@a", "esplora@b")).toBe(true);
    expect(sameCursorFamily("esplora", "esplora@b")).toBe(true);
    expect(sameCursorFamily("esplora@a", "blockchair")).toBe(false);
  });
});
