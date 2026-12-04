import { describe, expect, it } from "vitest";
import {
  counterparties,
  mergeTransactions,
  netValueForAddress,
  preferTransaction,
  projectAddressEdges,
  txLinks,
} from "@/domain/graph";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const txs = buildFixtureTransactions(1_000);
const byId = Object.fromEntries(txs.map((t) => [t.txid, t]));
const theft = byId[deriveTxid("theft")];
const mixerOut = byId[deriveTxid("mixer-out")];

describe("bipartite links", () => {
  it("links each address to the tx with its role and exact values", () => {
    const links = txLinks(theft);
    expect(links).toHaveLength(4);
    expect(links.filter((l) => l.role === "input").map((l) => l.address).sort()).toEqual([A.VICTIM_1, A.VICTIM_2].sort());
    const s1 = links.find((l) => l.address === A.SUSPECT_1)!;
    expect(s1.valueSats).toBe(180_000_000n);
  });

  it("skips null addresses (OP_RETURN) but keeps them in the tx", () => {
    const dep = byId[deriveTxid("exchange-deposit")];
    expect(dep.outputs).toHaveLength(2);
    expect(txLinks(dep).filter((l) => l.role === "output")).toHaveLength(1);
  });

  it("computes net value per address", () => {
    expect(netValueForAddress(theft, A.VICTIM_1)).toBe(-200_000_000n);
    expect(netValueForAddress(theft, A.SUSPECT_2)).toBe(69_990_000n);
  });
});

describe("counterparties", () => {
  it("incoming = inputs of txs paying the address; outgoing = outputs of txs it spends in", () => {
    expect(counterparties(theft, A.SUSPECT_1, "incoming").incoming.sort()).toEqual([A.VICTIM_1, A.VICTIM_2].sort());
    expect(counterparties(theft, A.SUSPECT_1, "outgoing").outgoing).toEqual([]);
    expect(counterparties(theft, A.VICTIM_1, "outgoing").outgoing.sort()).toEqual([A.SUSPECT_1, A.SUSPECT_2].sort());
  });
  it("excludes self (change)", () => {
    const payout = byId[deriveTxid("pool-payout")];
    expect(counterparties(payout, A.MINING_POOL, "both").outgoing).not.toContain(A.MINING_POOL);
  });
});

describe("projectAddressEdges", () => {
  it("does not invent per-pair amounts: value = output value to target in the shared tx", () => {
    const edges = projectAddressEdges([theft]);
    // 2 inputs × 2 outputs = 4 structural edges
    expect(edges).toHaveLength(4);
    const v1s1 = edges.find((e) => e.sourceAddressId === A.VICTIM_1 && e.targetAddressId === A.SUSPECT_1)!;
    const v2s1 = edges.find((e) => e.sourceAddressId === A.VICTIM_2 && e.targetAddressId === A.SUSPECT_1)!;
    // Both carry the full output value: it is "paid in a tx where source was an input", not a flow split.
    expect(v1s1.totalValueSats).toBe(180_000_000n);
    expect(v2s1.totalValueSats).toBe(180_000_000n);
    expect(v1s1.transactionIds).toEqual([theft.txid]);
  });

  it("restricts to visible addresses and aggregates across txs", () => {
    const visible = new Set([A.SUSPECT_4, A.MIXER_1, A.MIXER_2, A.MERCHANT]);
    const edges = projectAddressEdges(txs, visible);
    expect(edges.every((e) => visible.has(e.sourceAddressId) && visible.has(e.targetAddressId))).toBe(true);
    expect(edges.filter((e) => e.targetAddressId === A.SUSPECT_4)).toHaveLength(2);
    expect(mixerOut.inputs).toHaveLength(2);
  });

  it("marks reciprocal pairs as bidirectional", () => {
    const edges = projectAddressEdges(txs);
    const a = edges.find((e) => e.sourceAddressId === A.SUSPECT_4 && e.targetAddressId === A.SUSPECT_1);
    expect(a).toBeDefined();
    expect(edges.find((e) => e.sourceAddressId === A.SUSPECT_1 && e.targetAddressId === A.SUSPECT_4)).toBeUndefined();
    expect(a!.direction).toBe("forward");
  });
});

describe("mergeTransactions", () => {
  it("deduplicates by txid and never drops existing entries", () => {
    const first = mergeTransactions({}, [theft, mixerOut]);
    expect(first.added).toHaveLength(2);
    const second = mergeTransactions(first.merged, [theft, byId[deriveTxid("coinbase")]]);
    expect(second.added).toEqual([deriveTxid("coinbase")]);
    expect(Object.keys(second.merged)).toHaveLength(3);
  });

  it("prefers complete, then confirmed, then fresher versions", () => {
    const truncated = { ...theft, complete: false, provenance: { ...theft.provenance, fetchedAt: 9_999 } };
    expect(preferTransaction(theft, truncated)).toBe(theft);
    const mempool = { ...theft, status: "mempool" as const, provenance: { ...theft.provenance, fetchedAt: 9_999 } };
    expect(preferTransaction(mempool, theft)).toBe(theft);
    const fresher = { ...theft, confirmations: 999, provenance: { ...theft.provenance, fetchedAt: 9_999 } };
    expect(preferTransaction(theft, fresher)).toBe(fresher);
  });
});
