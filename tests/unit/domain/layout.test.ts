import { describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { computeLayout, NODE_SIZE } from "@/features/graph/layout";
import { buildRenderGraph } from "@/features/graph/render-model";
import type { WireTransaction } from "@/lib/api-client";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const txs = buildFixtureTransactions(1).map((t) => toWire(t) as WireTransaction);
const all = Object.fromEntries(txs.map((t) => [t.txid, t]));
const graphAddresses = [...new Set(txs.flatMap((t) => [...t.inputs, ...t.outputs].map((x) => x.address).filter((a): a is string => !!a)))];

function layoutFor(viewMode: "bipartite" | "address") {
  const g = buildRenderGraph({ addresses: {}, graphAddresses, transactions: all, positions: {}, viewMode, selectedId: null, highlighted: [], hiddenClusters: [], search: "" });
  return { g, pos: computeLayout(g.nodes.map((n) => ({ id: n.id, kind: n.data.kind })), g.edges) };
}

describe("computeLayout", () => {
  it("lays out every node without overlaps", () => {
    const { g, pos } = layoutFor("bipartite");
    expect(Object.keys(pos)).toHaveLength(g.nodes.length);
    const boxes = g.nodes.map((n) => ({ ...pos[n.id], ...NODE_SIZE[n.data.kind] }));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `${g.nodes[i].id} vs ${g.nodes[j].id}`).toBe(false);
      }
  });

  it("follows fund flow left → right (input → tx → output)", () => {
    const { pos } = layoutFor("bipartite");
    const tx = `tx:${deriveTxid("theft")}`;
    expect(pos[`addr:${A.VICTIM_1}`].x).toBeLessThan(pos[tx].x);
    expect(pos[tx].x).toBeLessThan(pos[`addr:${A.SUSPECT_1}`].x);
    expect(pos[`addr:${A.SUSPECT_1}`].x).toBeLessThan(pos[`addr:${A.MIXER_1}`].x);
  });

  it("works for the address-only view and is deterministic", () => {
    const a = layoutFor("address").pos;
    const b = layoutFor("address").pos;
    expect(a).toEqual(b);
    expect(a[`addr:${A.VICTIM_1}`].x).toBeLessThan(a[`addr:${A.SUSPECT_1}`].x);
  });

  it("handles empty graphs and isolated nodes", () => {
    expect(computeLayout([], [])).toEqual({});
    const p = computeLayout([{ id: "a", kind: "address" }, { id: "b", kind: "address" }], []);
    expect(Object.keys(p)).toEqual(["a", "b"]);
  });
});
