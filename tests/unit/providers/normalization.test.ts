import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalization } from "@/server/providers/normalization";
import { ProviderError } from "@/server/providers/types";

const fx = (p: string) => JSON.parse(readFileSync(join(__dirname, "../../fixtures", p), "utf8"));
const n = normalization;

describe("Tokenview normalisation", () => {
  it("converts a tx: BTC strings → sats, outpoints, confirmed status", () => {
    const data = n.tokenview.unwrapTokenview(fx("tokenview/tx.json"), "tx");
    const tx = n.tokenview.normalizeTokenviewTx(data, 1_000, "/tx/btc/x");
    expect(tx.status).toBe("confirmed");
    expect(tx.blockHeight).toBe(573346);
    expect(tx.feeSats).toBe(10_775n);
    expect(tx.inputs[0]).toMatchObject({ prevVout: 1, valueSats: 7_920_632n, address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", isCoinbase: false });
    expect(tx.outputs.map((o) => o.valueSats)).toEqual([7_849_857n, 60_000n]);
    expect(tx.complete).toBe(true);
    expect(tx.provenance).toMatchObject({ provider: "tokenview", kind: "reported", fetchedAt: 1_000 });
    expect(n.checkTransaction(tx)).toEqual([]);
  });

  it("detects mempool txs", () => {
    const data = n.tokenview.unwrapTokenview(fx("tokenview/mempool-tx.json"), "tx");
    const tx = n.tokenview.normalizeTokenviewTx(data, 1, undefined);
    expect(tx.status).toBe("mempool");
    expect(tx.blockHeight).toBeNull();
    expect(tx.confirmations).toBe(0);
  });

  it("derives address stats (spend is reported negative)", () => {
    const data = n.tokenview.unwrapTokenview(fx("tokenview/address.json"), "address");
    const info = n.tokenview.normalizeTokenviewAddressInfo(data, "mainnet");
    expect(info.totalReceivedSats).toBe(12_920_632n);
    expect(info.totalSentSats).toBe(7_920_632n);
    expect(info.balanceSats).toBe(5_000_000n);
    expect(info.txCount).toBe(3);
  });

  it("pages address txs with a cursor while total allows", () => {
    const data = n.tokenview.unwrapTokenview(fx("tokenview/address.json"), "address");
    const page = n.tokenview.normalizeTokenviewAddressTxs(data, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", 1, 1, 1, undefined);
    expect(page.transactions).toHaveLength(1);
    expect(page.nextCursor).toBe("2");
  });

  it("maps envelope errors", () => {
    expect(() => n.tokenview.unwrapTokenview({ code: 404, msg: "no data", data: null }, "x")).toThrowError(/not_found/);
    expect(() => n.tokenview.unwrapTokenview({ code: 10001, msg: "apikey invalid", data: "x" }, "x")).toThrowError(ProviderError);
    expect(() => n.tokenview.unwrapTokenview({ nope: 1 }, "x")).toThrowError(/bad_response/);
  });
});

describe("WalletExplorer normalisation", () => {
  it("maps address-lookup to a provider-reported heuristic cluster", () => {
    const a = n.walletexplorer.normalizeWalletExplorerLookup(fx("walletexplorer/address-lookup.json"), "1abc", 5, "/address-lookup");
    expect(a).not.toBeNull();
    expect(a!.cluster).toMatchObject({
      id: "walletexplorer:000003a2f31608c0",
      provider: "walletexplorer",
      externalClusterId: "000003a2f31608c0",
      label: "BTC-e.com",
      origin: "provider-reported",
    });
    expect(a!.cluster.heuristic).toMatch(/common-input-ownership/);
    expect(a!.provenance.heuristic).toMatch(/common-input-ownership/);
  });

  it("returns null when not found and no label for unlabelled wallets", () => {
    expect(n.walletexplorer.normalizeWalletExplorerLookup(fx("walletexplorer/address-lookup-notfound.json"), "x", 1)).toBeNull();
    const un = n.walletexplorer.normalizeWalletExplorerLookup(fx("walletexplorer/address-lookup-unlabelled.json"), "x", 1);
    expect(un!.cluster.label).toBeNull();
    expect(n.walletexplorer.normalizeWalletExplorerLabels(fx("walletexplorer/address-lookup-unlabelled.json"), 1)).toEqual([]);
  });

  it("labels are unverified provider assertions with a category guess", () => {
    const [label] = n.walletexplorer.normalizeWalletExplorerLabels(fx("walletexplorer/address-lookup.json"), 1);
    expect(label).toMatchObject({ name: "BTC-e.com", category: "exchange", source: "walletexplorer", verifiedAt: null });
    expect(label.confidence).toBeLessThan(1);
  });

  it("categorises common label patterns", () => {
    expect(n.walletexplorer.categorizeLabel("BitcoinFog")).toBe("mixer");
    expect(n.walletexplorer.categorizeLabel("SatoshiDice.com")).toBe("gambling");
    expect(n.walletexplorer.categorizeLabel("SilkRoadMarketplace")).toBe("marketplace");
    expect(n.walletexplorer.categorizeLabel("BitPay.com")).toBe("service");
    expect(n.walletexplorer.categorizeLabel("Eligius")).toBe("mining_pool");
    expect(n.walletexplorer.categorizeLabel("SomethingUnknown")).toBe("other");
  });

  it("maps wallet-addresses with scientific-notation BTC and skips non-standard entries", () => {
    const page = n.walletexplorer.normalizeWalletExplorerWalletAddresses(fx("walletexplorer/wallet-addresses.json"), 0, 1);
    expect(page!.addresses).toHaveLength(2);
    expect(page!.addresses[0]).toMatchObject({ balanceSats: 119_570_589n, incomingTxCount: 4, lastUsedInBlock: 974669 });
    expect(page!.addresses[1].balanceSats).toBe(600n);
    expect(page!.total).toBe(478474);
    expect(page!.nextOffset).toBe(3);
  });

  it("surfaces API errors", () => {
    expect(() => n.walletexplorer.normalizeWalletExplorerLookup({ error: "invalid address" }, "x", 1)).toThrowError(/invalid address/);
  });
});

describe("Esplora normalisation", () => {
  it("computes balances from chain stats and mempool delta", () => {
    const info = n.esplora.normalizeEsploraAddress(fx("esplora/address.json"), "mainnet");
    expect(info).toMatchObject({ balanceSats: 150_000n, totalReceivedSats: 250_000n, totalSentSats: 100_000n, txCount: 4, mempoolBalanceDeltaSats: 5_000n });
  });

  it("maps vin/vout with prevouts, OP_RETURN and confirmations from tip", () => {
    const tx = n.esplora.normalizeEsploraTx(fx("esplora/tx.json"), 978_700, 1);
    expect(tx.confirmations).toBe(101);
    expect(tx.inputs.map((i) => [i.prevVout, i.valueSats])).toEqual([[0, 100_000n], [3, 50_000n]]);
    expect(tx.outputs[1]).toMatchObject({ address: null, valueSats: 0n, scriptType: "op_return" });
    expect(n.checkTransaction(tx)).toEqual([]);
  });

  it("handles coinbase and non-address outputs (p2pk)", () => {
    const tx = n.esplora.normalizeEsploraTx(fx("esplora/coinbase-tx.json"), null, 1);
    expect(tx.inputs[0]).toMatchObject({ isCoinbase: true, prevTxid: null, address: null, valueSats: null });
    expect(tx.outputs[0].address).toBeNull();
    expect(tx.confirmations).toBeNull(); // tip unknown → not guessed
  });
});

describe("Blockchair normalisation", () => {
  it("parses address dashboard with UTC times", () => {
    const { info, txids, tipHeight } = n.blockchair.normalizeBlockchairAddress(fx("blockchair/address.json"), "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", "mainnet");
    expect(info.balanceSats).toBe(150_000n);
    expect(info.firstSeenAt).toBe(Date.UTC(2019, 3, 26, 16, 40, 56) / 1000);
    expect(info.mempoolBalanceDeltaSats).toBe(1_000n);
    expect(txids).toHaveLength(1);
    expect(tipHeight).toBe(978700);
  });

  it("maps input rows (spent outputs) to outpoints", () => {
    const [tx] = n.blockchair.normalizeBlockchairTransactions(fx("blockchair/transactions.json"), 1);
    expect(tx.inputs[1]).toMatchObject({ index: 1, prevTxid: "9c0e6d0f5f9b5c8e0f3e7a1d2c4b6a8e0f1d3c5b7a9e1f3d5c7b9a1e3f5d7c9b", prevVout: 3, valueSats: 50_000n });
    expect(tx.outputs[0].spentByTxid).toBeNull();
    expect(tx.outputs[1].spentByTxid).toBe("d00d");
    expect(tx.confirmations).toBe(101);
    expect(n.checkTransaction(tx)).toEqual([]);
  });

  it("maps context error codes", () => {
    expect(() => n.blockchair.normalizeBlockchairTransactions({ data: {}, context: { code: 430 } }, 1)).toThrowError(/rate_limited/);
  });
});

describe("DataNormalizationService checks", () => {
  it("flags fee mismatches", () => {
    const data = n.tokenview.unwrapTokenview(fx("tokenview/tx.json"), "tx");
    const tx = n.tokenview.normalizeTokenviewTx(data, 1);
    expect(n.checkTransaction({ ...tx, feeSats: 1n }).map((i) => i.code)).toContain("fee_mismatch");
  });

  it("merges address info by priority, recording field sources", () => {
    const base = { address: "a", network: "mainnet" as const, balanceSats: null, totalReceivedSats: 5n, totalSentSats: null, txCount: null, mempoolBalanceDeltaSats: null, firstSeenAt: null, lastSeenAt: null };
    const { info, fieldSources } = n.mergeAddressInfo([
      { provider: "tokenview", info: base },
      { provider: "esplora", info: { ...base, totalReceivedSats: 7n, firstSeenAt: 10 } },
    ]);
    expect(info.totalReceivedSats).toBe(5n);
    expect(info.firstSeenAt).toBe(10);
    expect(fieldSources.firstSeenAt).toBe("esplora");
  });
});
