import { describe, expect, it } from "vitest";
import { validateBitcoinAddress } from "@/domain/address";
import { normalization } from "@/server/providers/normalization";
import { A, FIXTURE_CLUSTERS } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions, MockProvider } from "@/server/providers/mock/mock-provider";

describe("fixture dataset", () => {
  const txs = buildFixtureTransactions();

  it("uses checksum-valid mainnet addresses", () => {
    for (const a of Object.values(A)) expect(validateBitcoinAddress(a)).toMatchObject({ valid: true, network: "mainnet" });
  });

  it("is internally consistent UTXO data (fee = Σin − Σout, no double spends)", () => {
    for (const tx of txs) expect(normalization.checkTransaction(tx), tx.txid).toEqual([]);
    const spent = txs.flatMap((t) => t.inputs.filter((i) => !i.isCoinbase).map((i) => `${i.prevTxid}:${i.prevVout}`));
    expect(new Set(spent).size).toBe(spent.length);
  });

  it("contains a mempool tx, a coinbase and a multi-input/multi-output tx", () => {
    expect(txs.some((t) => t.status === "mempool")).toBe(true);
    expect(txs.some((t) => t.inputs.some((i) => i.isCoinbase))).toBe(true);
    expect(txs.some((t) => t.inputs.length > 1 && t.outputs.length > 1)).toBe(true);
  });

  it("every cluster address is unique to one cluster", () => {
    const all = FIXTURE_CLUSTERS.flatMap((c) => c.addresses);
    expect(new Set(all).size).toBe(all.length);
  });

  it("address balances equal the sum of unspent confirmed outputs", async () => {
    const p = new MockProvider();
    const ctx = { signal: AbortSignal.timeout(1000) };
    for (const address of Object.values(A)) {
      const info = await p.getAddressInfo(address, ctx);
      const utxo = txs
        .filter((t) => t.status === "confirmed")
        .flatMap((t) => t.outputs.filter((o) => o.address === address).map((o) => ({ o, t })))
        .filter(({ o }) => {
          const spender = txs.find((s) => s.txid === o.spentByTxid);
          return !spender || spender.status === "mempool";
        })
        .reduce((s, { o }) => s + o.valueSats, 0n);
      expect(info.balanceSats, address).toBe(utxo);
    }
  });
});
