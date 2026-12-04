import { describe, expect, it } from "vitest";
import { type ExploreFilters, rejectReason, relateTransaction, resolveTimeRange } from "@/domain/explore";
import { findShortestPath } from "@/domain/graph";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const txs = buildFixtureTransactions(1);
const tx = (seed: string) => txs.find((t) => t.txid === deriveTxid(seed))!;
const BASE = 1_780_000_000;
const DAY = 86_400;
const NOW = BASE + 200 * DAY;
const open: ExploreFilters = { includeMempool: true };

describe("relateTransaction", () => {
  it("outgoing when the address is an input; amount excludes change back to it", () => {
    const r = relateTransaction(tx("pool-payout"), A.MINING_POOL);
    expect(r.direction).toBe("outgoing");
    expect(r.amountSats).toBe(300_000_000n); // 1.0 + 2.0, not the 0.1299 change
    expect(r.counterparties.sort()).toEqual([A.EXCHANGE_HOT_1, A.VICTIM_1].sort());
  });

  it("incoming when the address only receives; counterparties are all inputs", () => {
    const r = relateTransaction(tx("theft"), A.SUSPECT_1);
    expect(r).toMatchObject({ direction: "incoming", amountSats: 180_000_000n });
    expect(r.counterparties.sort()).toEqual([A.VICTIM_1, A.VICTIM_2].sort());
  });

  it("coinbase incoming has no counterparties", () => {
    expect(relateTransaction(tx("coinbase"), A.MINING_POOL)).toMatchObject({ direction: "incoming", counterparties: [] });
  });

  it("unrelated txs", () => {
    expect(relateTransaction(tx("coinbase"), A.SUSPECT_1).direction).toBe("unrelated");
  });
});

describe("rejectReason", () => {
  it("filters by direction", () => {
    expect(rejectReason(tx("theft"), A.SUSPECT_1, "outgoing", open, NOW)).toBe("direction");
    expect(rejectReason(tx("theft"), A.SUSPECT_1, "incoming", open, NOW)).toBeNull();
    expect(rejectReason(tx("theft"), A.SUSPECT_1, "both", open, NOW)).toBeNull();
  });

  it("filters mempool and confirmations", () => {
    const m = tx("mempool-spend");
    expect(rejectReason(m, A.SUSPECT_1, "both", { includeMempool: false }, NOW)).toBe("mempool");
    expect(rejectReason(m, A.SUSPECT_1, "both", { includeMempool: true, minConfirmations: 1 }, NOW)).toBe("confirmations");
    expect(rejectReason(m, A.SUSPECT_1, "both", open, NOW)).toBeNull();
  });

  it("filters by inclusive date window; mempool counts as now", () => {
    const theft = tx("theft"); // BASE + 60d
    expect(rejectReason(theft, A.SUSPECT_1, "both", { ...open, dateFrom: BASE + 60 * DAY }, NOW)).toBeNull();
    expect(rejectReason(theft, A.SUSPECT_1, "both", { ...open, dateFrom: BASE + 60 * DAY + 1 }, NOW)).toBe("date");
    expect(rejectReason(theft, A.SUSPECT_1, "both", { ...open, dateTo: BASE + 59 * DAY }, NOW)).toBe("date");
    expect(rejectReason(tx("mempool-spend"), A.SUSPECT_1, "both", { ...open, dateFrom: NOW - 10 }, NOW)).toBeNull();
    expect(rejectReason(tx("mempool-spend"), A.SUSPECT_1, "both", { ...open, dateTo: NOW - 10 }, NOW)).toBe("date");
  });

  it("filters by the direction-relevant amount", () => {
    const t = tx("theft");
    expect(rejectReason(t, A.SUSPECT_1, "incoming", { ...open, minAmountSats: 180_000_001n }, NOW)).toBe("amount");
    expect(rejectReason(t, A.SUSPECT_1, "incoming", { ...open, minAmountSats: 180_000_000n, maxAmountSats: 180_000_000n }, NOW)).toBeNull();
    expect(rejectReason(t, A.VICTIM_1, "outgoing", { ...open, maxAmountSats: 249_989_999n }, NOW)).toBe("amount");
  });
});

describe("resolveTimeRange", () => {
  it("maps presets to windows", () => {
    expect(resolveTimeRange("24h", 1_000_000)).toEqual({ dateFrom: 1_000_000 - 86_400 });
    expect(resolveTimeRange("1y", 100_000_000)).toEqual({ dateFrom: 100_000_000 - 365 * 86_400 });
    expect(resolveTimeRange("all", 5)).toEqual({});
    expect(resolveTimeRange("custom", 5, { from: 1, to: 2 })).toEqual({ dateFrom: 1, dateTo: 2 });
  });
});

describe("findShortestPath", () => {
  it("follows input → tx → output direction", () => {
    const p = findShortestPath(txs, A.VICTIM_1, A.SUSPECT_4)!;
    expect(p.hops).toBe(3);
    expect(p.steps.map((s) => s.id)).toEqual([
      A.VICTIM_1,
      deriveTxid("theft"),
      A.SUSPECT_1,
      deriveTxid("to-mixer"),
      A.MIXER_1,
      deriveTxid("mixer-out"),
      A.SUSPECT_4,
    ]);
  });

  it("returns null against the flow direction unless undirected", () => {
    expect(findShortestPath(txs, A.SUSPECT_4, A.VICTIM_1)).toBeNull();
    expect(findShortestPath(txs, A.SUSPECT_4, A.VICTIM_1, { directed: false })).not.toBeNull();
  });

  it("respects maxHops", () => {
    expect(findShortestPath(txs, A.VICTIM_1, A.SUSPECT_4, { maxHops: 2 })).toBeNull();
  });
});
