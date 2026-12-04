import { describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { buildRenderGraph, type RenderInput } from "@/features/graph/render-model";
import type { WireTransaction } from "@/lib/api-client";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const txs = buildFixtureTransactions(1).map((t) => toWire(t) as WireTransaction);
const theft = txs.find((t) => t.txid === deriveTxid("theft"))!;

const base = (over: Partial<RenderInput> = {}): RenderInput => ({
  addresses: {},
  graphAddresses: [A.VICTIM_1, A.VICTIM_2, A.SUSPECT_1, A.SUSPECT_2],
  transactions: { [theft.txid]: theft },
  positions: {},
  viewMode: "bipartite",
  selectedId: null,
  highlighted: [],
  hiddenClusters: [],
  search: "",
  ...over,
});

describe("buildRenderGraph", () => {
  it("bipartite: one tx node, input edges into it and output edges out of it", () => {
    const g = buildRenderGraph(base());
    expect(g.nodes.filter((n) => n.data.kind === "tx")).toHaveLength(1);
    expect(g.edges.filter((e) => e.kind === "input").every((e) => e.target === `tx:${theft.txid}`)).toBe(true);
    expect(g.edges.filter((e) => e.kind === "output").map((e) => e.valueSats).sort()).toEqual(["180000000", "69990000"].sort());
  });

  it("address view: structural projection without tx nodes", () => {
    const g = buildRenderGraph(base({ viewMode: "address" }));
    expect(g.nodes.every((n) => n.data.kind === "address")).toBe(true);
    expect(g.edges).toHaveLength(4);
    expect(g.edges.every((e) => e.kind === "projected" && e.txids[0] === theft.txid)).toBe(true);
  });

  it("hides nodes of hidden clusters and their edges", () => {
    const details = {
      node: {} as never,
      info: null,
      labels: [],
      gaps: [],
      clusters: [{ address: A.VICTIM_1, cluster: { id: "mock:victim" } as never, provenance: {} as never }],
    };
    const g = buildRenderGraph(base({ addresses: { [A.VICTIM_1]: details as never }, hiddenClusters: ["mock:victim"] }));
    expect(g.nodes.find((n) => n.id === `addr:${A.VICTIM_1}`)).toBeUndefined();
    expect(g.edges.find((e) => e.source === `addr:${A.VICTIM_1}`)).toBeUndefined();
  });

  it("dims nodes that don't match the search", () => {
    const g = buildRenderGraph(base({ search: A.SUSPECT_1.slice(0, 12) }));
    const s1 = g.nodes.find((n) => n.id === `addr:${A.SUSPECT_1}`)!;
    const v1 = g.nodes.find((n) => n.id === `addr:${A.VICTIM_1}`)!;
    expect(s1.dimmed).toBe(false);
    expect(v1.dimmed).toBe(true);
  });
});

describe("buildRenderGraph clustering & entity filters", () => {
  const all = txs.reduce<Record<string, WireTransaction>>((m, t) => ((m[t.txid] = t), m), {});
  const graphAddresses = [A.VICTIM_1, A.VICTIM_2, A.SUSPECT_1, A.MIXER_1, A.MIXER_2];
  const prov = { provider: "mock", kind: "reported", fetchedAt: 1, cached: false };
  const details = (address: string, category: string | null) =>
    ({
      node: { address, entityId: null },
      info: null,
      clusters: [],
      gaps: [],
      labels: category ? [{ name: `${category}-entity`, category, source: "mock", confidence: 0.6, verifiedAt: null, provenance: prov }] : [],
    }) as never;

  it("local colour mode clusters co-spent inputs from loaded transactions", () => {
    const g = buildRenderGraph(base({ graphAddresses, transactions: all, colorMode: "local" }));
    const cluster = (a: string) => (g.nodes.find((n) => n.id === `addr:${a}`)!.data as { clusterId: string | null }).clusterId;
    expect(cluster(A.VICTIM_1)).toBe(cluster(A.VICTIM_2));
    expect(cluster(A.VICTIM_1)).toMatch(/^local:/);
    expect(cluster(A.MIXER_1)).toBe(cluster(A.MIXER_2));
    expect(cluster(A.SUSPECT_1)).toBeNull();
    const none = buildRenderGraph(base({ graphAddresses, transactions: all, colorMode: "none" }));
    expect(none.nodes.every((n) => n.data.kind !== "address" || n.data.clusterId === null)).toBe(true);
  });

  it("hides addresses by entity category (incl. unlabelled), keeping unloaded ones", () => {
    const addresses = { [A.MIXER_1]: details(A.MIXER_1, "mixer"), [A.SUSPECT_1]: details(A.SUSPECT_1, null) };
    const g = buildRenderGraph(base({ graphAddresses, transactions: all, addresses, hiddenCategories: ["mixer", "unlabelled"] }));
    const ids = g.nodes.map((n) => n.id);
    expect(ids).not.toContain(`addr:${A.MIXER_1}`);
    expect(ids).not.toContain(`addr:${A.SUSPECT_1}`);
    expect(ids).toContain(`addr:${A.MIXER_2}`); // details not loaded → never hidden by category
  });

  it("solo cluster dims addresses outside it", () => {
    const g0 = buildRenderGraph(base({ graphAddresses, transactions: all, colorMode: "local" }));
    const victimCluster = (g0.nodes.find((n) => n.id === `addr:${A.VICTIM_1}`)!.data as { clusterId: string }).clusterId;
    const g = buildRenderGraph(base({ graphAddresses, transactions: all, colorMode: "local", soloCluster: victimCluster }));
    expect(g.nodes.find((n) => n.id === `addr:${A.VICTIM_2}`)!.dimmed).toBe(false);
    expect(g.nodes.find((n) => n.id === `addr:${A.MIXER_1}`)!.dimmed).toBe(true);
  });
});

describe("buildRenderGraph path-only view", () => {
  it("shows only address and tx nodes in onlyNodeIds, in both views", () => {
    const all = txs.reduce<Record<string, WireTransaction>>((m, t) => ((m[t.txid] = t), m), {});
    const theftId = theft.txid;
    const only = new Set([`addr:${A.VICTIM_1}`, `addr:${A.SUSPECT_1}`, `tx:${theftId}`]);
    const g = buildRenderGraph(base({ graphAddresses: [A.VICTIM_1, A.VICTIM_2, A.SUSPECT_1, A.SUSPECT_2, A.MIXER_1], transactions: all, onlyNodeIds: only }));
    expect(g.nodes.map((n) => n.id).sort()).toEqual([...only].sort());
    expect(g.edges.map((e) => e.kind).sort()).toEqual(["input", "output"]);
    const proj = buildRenderGraph(base({ graphAddresses: [A.VICTIM_1, A.SUSPECT_1, A.MIXER_1], transactions: all, viewMode: "address", onlyNodeIds: only }));
    expect(proj.edges.map((e) => [e.source, e.target])).toEqual([[`addr:${A.VICTIM_1}`, `addr:${A.SUSPECT_1}`]]);
  });
});
