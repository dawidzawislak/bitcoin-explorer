import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BlockchairProvider } from "@/server/providers/adapters/blockchair";
import { EsploraProvider } from "@/server/providers/adapters/esplora";
import { TokenviewProvider } from "@/server/providers/adapters/tokenview";
import { WalletExplorerProvider } from "@/server/providers/adapters/walletexplorer";
import { encodeTagged } from "@/domain/serialization";
import { redactUrl } from "@/server/providers/http";
import { ProviderError } from "@/server/providers/types";

const fx = (p: string) => readFileSync(join(__dirname, "../../fixtures", p), "utf8");
const ctx = () => ({ signal: AbortSignal.timeout(1_000) });

function stubFetch(routes: Record<string, { status?: number; body: string; headers?: Record<string, string> }>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    if (!hit) return new Response("not found", { status: 404 });
    return new Response(hit[1].body, { status: hit[1].status ?? 200, headers: hit[1].headers });
  };
  return { impl, calls };
}

describe("TokenviewProvider", () => {
  it("builds URLs with the api key and never puts the key into provenance", async () => {
    const { impl, calls } = stubFetch({ "/tx/btc/": { body: fx("tokenview/tx.json") } });
    const p = new TokenviewProvider({ apiKey: "SECRET", baseUrl: "https://services.tokenview.io/vipapi", fetchImpl: impl });
    const tx = await p.getTransaction("0b2f", ctx());
    expect(calls[0]).toBe("https://services.tokenview.io/vipapi/tx/btc/0b2f?apikey=SECRET");
    expect(tx.provenance.resource).toBe("/vipapi/tx/btc/0b2f?apikey=***");
    expect(encodeTagged(tx)).not.toContain("SECRET");
  });

  it("uses path pagination for address txs", async () => {
    const { impl, calls } = stubFetch({ "/address/btc/": { body: fx("tokenview/address.json") } });
    const p = new TokenviewProvider({ apiKey: "k", baseUrl: "https://x/vipapi", fetchImpl: impl });
    const page = await p.getAddressTransactions("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", { cursor: "2", limit: 1 }, ctx());
    expect(calls[0]).toContain("/address/btc/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa/2/1?");
    expect(page.nextCursor).toBe("3");
  });

  it("maps HTTP 429 with Retry-After", async () => {
    const { impl } = stubFetch({ "/tx/": { status: 429, body: "", headers: { "retry-after": "2" } } });
    const p = new TokenviewProvider({ apiKey: "k", baseUrl: "https://x/vipapi", fetchImpl: impl });
    const err = await p.getTransaction("t", ctx()).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err).toMatchObject({ kind: "rate_limited", retryAfterMs: 2000, retryable: true });
  });

  it("requires an API key", () => {
    expect(() => new TokenviewProvider({ apiKey: "", baseUrl: "https://x" })).toThrow(/TOKENVIEW_API_KEY/);
  });
});

describe("WalletExplorerProvider lookup sharing", () => {
  it("serves cluster and labels from a single address-lookup request", async () => {
    const { impl, calls } = stubFetch({ "/address-lookup": { body: fx("walletexplorer/address-lookup.json") } });
    const p = new WalletExplorerProvider({ baseUrl: "https://www.walletexplorer.com/api/1", fetchImpl: impl });
    const [cluster, labels] = await Promise.all([p.getWalletCluster("1abc", ctx()), p.getAddressLabels("1abc", ctx())]);
    expect(cluster?.cluster.label).toBe("BTC-e.com");
    expect(labels[0].name).toBe("BTC-e.com");
    expect(calls).toHaveLength(1);
  });
});

describe("WalletExplorerProvider", () => {
  it("looks up clusters and rounds offsets to multiples of 100", async () => {
    const { impl, calls } = stubFetch({
      "/address-lookup": { body: fx("walletexplorer/address-lookup.json") },
      "/wallet-addresses": { body: fx("walletexplorer/wallet-addresses.json") },
    });
    const p = new WalletExplorerProvider({ baseUrl: "https://www.walletexplorer.com/api/1", fetchImpl: impl });
    const a = await p.getWalletCluster("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", ctx());
    expect(a?.cluster.externalClusterId).toBe("000003a2f31608c0");
    await p.getClusterAddresses("00000e7158503ed8", { offset: 250, limit: 100 }, ctx());
    expect(calls[1]).toContain("wallet=00000e7158503ed8&from=200&count=100");
    await p.getClusterAddresses("00000e7158503ed8", { offset: 0, limit: 5 }, ctx());
    expect(calls[2]).toContain("from=0&count=100"); // page size aligned so nextOffset stays a multiple of 100
  });
});

describe("BlockchairProvider", () => {
  it("maps HTTP 430 (temporary IP blacklist) to rate_limited", async () => {
    const { impl } = stubFetch({ "/dashboards/": { status: 430, body: '{"context":{"code":430}}' } });
    const p = new BlockchairProvider({ baseUrl: "https://api.blockchair.com/bitcoin", fetchImpl: impl });
    await expect(p.getTransaction("t", ctx())).rejects.toMatchObject({ kind: "rate_limited", status: 430 });
  });
});

describe("EsploraProvider", () => {
  it("derives confirmations from the tip height", async () => {
    const { impl } = stubFetch({
      "/blocks/tip/height": { body: "978700" },
      "/tx/": { body: fx("esplora/tx.json") },
    });
    const p = new EsploraProvider({ baseUrl: "https://blockstream.info/api", network: "mainnet", fetchImpl: impl });
    const tx = await p.getTransaction("c1b5", ctx());
    expect(tx.confirmations).toBe(101);
  });

  it("maps 5xx to retryable unavailable", async () => {
    const { impl } = stubFetch({ "/address/": { status: 503, body: "" } });
    const p = new EsploraProvider({ baseUrl: "https://x", network: "mainnet", fetchImpl: impl });
    await expect(p.getAddressInfo("a", ctx())).rejects.toMatchObject({ kind: "unavailable", retryable: true });
  });
});

describe("redactUrl", () => {
  it("masks key-like query params", () => {
    expect(redactUrl("https://a/b?apikey=1&key=2&token=3&x=4")).toBe("https://a/b?apikey=***&key=***&token=***&x=4");
  });
});
