import { describe, expect, it } from "vitest";
import { inferCommonInputClusters, looksLikeCoinJoin } from "@/domain/clustering";
import { deriveEntities, entityIdForName, primaryLabel } from "@/domain/entities";
import type { AddressLabel, BitcoinTransaction } from "@/domain/models";
import { A } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const prov = { provider: "mock" as const, kind: "reported" as const, fetchedAt: 1, cached: false };
const label = (over: Partial<AddressLabel>): AddressLabel => ({
  name: "X",
  category: "exchange",
  source: "walletexplorer",
  confidence: 0.6,
  verifiedAt: null,
  provenance: prov,
  ...over,
});

function syntheticTx(txid: string, inputs: string[], outputs: [string, bigint][]): BitcoinTransaction {
  return {
    txid,
    status: "confirmed",
    timestamp: 1,
    blockHeight: 1,
    blockHash: null,
    confirmations: 10,
    feeSats: 0n,
    inputs: inputs.map((address, index) => ({ index, address, prevTxid: "p", prevVout: index, valueSats: 100n, isCoinbase: false })),
    outputs: outputs.map(([address, valueSats], index) => ({ index, address, valueSats, scriptType: null })),
    complete: true,
    provider: "mock",
    provenance: prov,
  };
}

describe("local common-input-ownership clustering", () => {
  it("links co-spent inputs in the fixture dataset with evidence", () => {
    const r = inferCommonInputClusters(buildFixtureTransactions(1));
    const victims = r.byAddress.get(A.VICTIM_1)!;
    expect(victims.addresses.sort()).toEqual([A.VICTIM_1, A.VICTIM_2].sort());
    expect(victims.evidenceTxids).toHaveLength(1);
    expect(r.byAddress.get(A.MIXER_1)!.addresses).toContain(A.MIXER_2);
    // single-input spenders are not clustered
    expect(r.byAddress.has(A.SUSPECT_1)).toBe(false);
  });

  it("is transitive and has a stable id (smallest member)", () => {
    const r = inferCommonInputClusters([syntheticTx("t1", ["c", "b"], [["z", 1n]]), syntheticTx("t2", ["b", "a"], [["z", 1n]])]);
    expect(r.clusters).toHaveLength(1);
    expect(r.clusters[0]).toMatchObject({ id: "local:a", addresses: ["a", "b", "c"], evidenceTxids: ["t1", "t2"] });
  });

  it("skips coinjoin-like transactions", () => {
    const cj = syntheticTx("cj", ["a", "b", "c", "d"], [["w", 5000n], ["x", 5000n], ["y", 5000n], ["z", 5000n], ["chg", 123n]]);
    expect(looksLikeCoinJoin(cj)).toBe(true);
    const r = inferCommonInputClusters([cj]);
    expect(r.clusters).toHaveLength(0);
    expect(r.skipped).toEqual([{ txid: "cj", reason: "coinjoin-like equal-value outputs" }]);
    expect(looksLikeCoinJoin(syntheticTx("pay", ["a", "b"], [["x", 100n], ["y", 7n]]))).toBe(false);
  });
});

describe("entities", () => {
  it("normalises names into stable ids", () => {
    expect(entityIdForName(" Bitstamp.NET ")).toBe(entityIdForName("bitstamp.net"));
  });

  it("primary label: verified > user > confidence", () => {
    const a = label({ name: "A", confidence: 0.9 });
    const b = label({ name: "B", source: "user", confidence: 0.5 });
    const c = label({ name: "C", confidence: 0.1, verifiedAt: 5 });
    expect(primaryLabel([a, b])?.name).toBe("B");
    expect(primaryLabel([a, b, c])?.name).toBe("C");
    expect(primaryLabel([])).toBeNull();
  });

  it("groups addresses into entities across sources and keeps verification status", () => {
    const ents = deriveEntities({
      addr1: [label({ name: "Bitstamp.net" })],
      addr2: [label({ name: "bitstamp.net", source: "user", verifiedAt: 10 })],
      addr3: [label({ name: "MurkMixer", category: "mixer" })],
      addr4: [],
    });
    expect(ents).toHaveLength(2);
    const bs = ents.find((e) => e.id === entityIdForName("bitstamp.net"))!;
    expect(bs.addresses.sort()).toEqual(["addr1", "addr2"]);
    expect(bs.verified).toBe(true);
    expect(bs.sources.sort()).toEqual(["user", "walletexplorer"]);
    expect(ents.find((e) => e.category === "mixer")?.verified).toBe(false);
  });
});
