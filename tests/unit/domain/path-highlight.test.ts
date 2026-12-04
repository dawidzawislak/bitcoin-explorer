import { describe, expect, it } from "vitest";
import { findShortestPath } from "@/domain/graph";
import { toWire } from "@/domain/serialization";
import { pathHighlightIds } from "@/features/investigation/actions";
import { buildRenderGraph } from "@/features/graph/render-model";
import type { WireTransaction } from "@/lib/api-client";
import { A } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

describe("pathHighlightIds", () => {
  it("highlights exactly the path's nodes and edges in both views", () => {
    const txs = buildFixtureTransactions(1);
    const path = findShortestPath(txs, A.VICTIM_1, A.MIXER_1)!;
    const ids = pathHighlightIds(path);
    const wire = Object.fromEntries(txs.map((t) => [t.txid, toWire(t) as WireTransaction]));
    const graphAddresses = [...new Set(txs.flatMap((t) => [...t.inputs, ...t.outputs].map((x) => x.address).filter((a): a is string => !!a)))];
    for (const viewMode of ["bipartite", "address"] as const) {
      const g = buildRenderGraph({ addresses: {}, graphAddresses, transactions: wire, positions: {}, viewMode, selectedId: null, highlighted: ids, hiddenClusters: [], search: "" });
      const hiEdges = g.edges.filter((e) => e.highlighted);
      expect(hiEdges.length).toBe(viewMode === "bipartite" ? 4 : 2);
      expect(g.nodes.filter((n) => n.highlighted).length).toBe(viewMode === "bipartite" ? 5 : 3);
    }
  });
});

describe("selectNewAddresses", () => {
  it("keeps the highest-value new counterparties within the cap", async () => {
    const { selectNewAddresses } = await import("@/features/investigation/actions");
    const tx = {
      inputs: [{ address: "in", valueSats: "1000" }],
      outputs: [
        { address: "a", valueSats: "10" },
        { address: "b", valueSats: "500" },
        { address: "c", valueSats: "300" },
        { address: null, valueSats: "0" },
        { address: "x", valueSats: "999" },
      ],
    };
    const r = selectNewAddresses([tx], new Set(["in"]), new Set(["x"]), 2);
    expect([...r.allowed]).toEqual(["b", "c"]);
    expect(r.capped).toEqual(["a"]);
  });
});
