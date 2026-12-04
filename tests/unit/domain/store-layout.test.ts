import { beforeEach, describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { freeSlot, useInvestigation } from "@/features/investigation/store";
import type { WireTransaction } from "@/lib/api-client";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const txs = buildFixtureTransactions(1).map((t) => toWire(t) as WireTransaction);
const tx = (seed: string) => txs.find((t) => t.txid === deriveTxid(seed))!;

describe("investigation store", () => {
  beforeEach(() => useInvestigation.getState().reset());

  it("freeSlot avoids overlapping existing nodes", () => {
    const p = freeSlot({ a: { x: 0, y: 0 }, b: { x: 0, y: 100 } }, { x: 0, y: 0 });
    expect(p).toEqual({ x: 0, y: 200 });
  });

  it("adding transactions deduplicates and never removes existing nodes", () => {
    const s = useInvestigation.getState();
    s.addAddressToGraph(A.VICTIM_1);
    s.addTransactions([tx("theft")], A.VICTIM_1);
    s.addTransactions([tx("theft"), tx("pool-payout")], A.VICTIM_1);
    const st = useInvestigation.getState();
    expect(Object.keys(st.transactions)).toHaveLength(2);
    expect(new Set(st.graphAddresses).size).toBe(st.graphAddresses.length);
    expect(st.graphAddresses).toEqual(expect.arrayContaining([A.VICTIM_1, A.VICTIM_2, A.SUSPECT_1, A.SUSPECT_2, A.MINING_POOL, A.EXCHANGE_HOT_1]));
    const pts = Object.values(st.positions);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.abs(pts[i].x - pts[j].x) >= 250 || Math.abs(pts[i].y - pts[j].y) >= 100).toBe(true);
  });

  it("focused address persists while a transaction is selected", () => {
    const s = useInvestigation.getState();
    s.select({ kind: "address", id: A.SUSPECT_1 });
    s.select({ kind: "tx", id: "abc" });
    expect(useInvestigation.getState().focusedAddress).toBe(A.SUSPECT_1);
  });
});

describe("exploration merge", () => {
  beforeEach(() => useInvestigation.getState().reset());

  it("returns what was added and skips excluded addresses", () => {
    const s = useInvestigation.getState();
    s.addAddressToGraph(A.SUSPECT_3);
    const r = s.addTransactions([tx("suspect-consolidation")], A.SUSPECT_3, { skipAddresses: [A.EXCHANGE_HOT_1] });
    expect(r.addedTxids).toEqual([deriveTxid("suspect-consolidation")]);
    expect(r.addedAddresses).toEqual([A.SUSPECT_2]);
    expect(useInvestigation.getState().graphAddresses).not.toContain(A.EXCHANGE_HOT_1);
    const again = s.addTransactions([tx("suspect-consolidation")], A.SUSPECT_3);
    expect(again.addedTxids).toEqual([]);
    expect(again.addedAddresses).toEqual([A.EXCHANGE_HOT_1]);
  });
});

describe("applyTraceResult", () => {
  beforeEach(() => useInvestigation.getState().reset());

  it("adds only traced addresses, lays out by depth and sets trace roles", () => {
    const s = useInvestigation.getState();
    const result = {
      stopReason: "completed",
      addresses: [
        { address: A.VICTIM_1, depth: 0, role: "source", expanded: true, labels: [], labelLookup: "skipped" },
        { address: A.SUSPECT_1, depth: 1, role: "intermediate", expanded: true, labels: [], labelLookup: "ok" },
        { address: A.MIXER_1, depth: 2, role: "terminal", expanded: false, labels: [], labelLookup: "ok" },
      ],
      transactions: [tx("theft"), tx("to-mixer")],
      paths: [],
      targetsFound: [],
      targetsNotFound: [],
      terminals: [],
      errors: [],
      stats: {},
      providers: [],
    } as never;
    s.upsertTrace("job1", { result, direction: "outgoing" });
    const added = useInvestigation.getState().applyTraceResult("job1");
    const st = useInvestigation.getState();
    expect(added).toEqual([A.VICTIM_1, A.SUSPECT_1, A.MIXER_1]);
    expect(st.graphAddresses).not.toContain(A.SUSPECT_2); // untraced output of theft
    expect(st.traceRoles).toEqual({ [A.VICTIM_1]: "source", [A.MIXER_1]: "terminal" });
    const x = (a: string) => st.positions[`addr:${a}`].x;
    expect(x(A.VICTIM_1)).toBeLessThan(x(A.SUSPECT_1));
    expect(x(A.SUSPECT_1)).toBeLessThan(x(A.MIXER_1));
    expect(Object.keys(st.transactions)).toHaveLength(2);
    expect(st.traces[0].applied).toBe(true);
  });
});
