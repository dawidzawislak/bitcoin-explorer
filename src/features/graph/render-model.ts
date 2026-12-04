/**
 * Renderer-agnostic graph model. Built from investigation state by a pure function;
 * any renderer (React Flow today, Cytoscape.js later) consumes `RenderGraph`.
 */
import { NEUTRAL_CLUSTER_COLOR } from "@/domain/cluster-colors";
import { projectAddressEdges } from "@/domain/graph";
import { type ClusterInfo, type ColorMode, computeClusterView } from "./cluster-view";
import type { ClusterOrigin, EntityCategory, TxStatus } from "@/domain/models";
import type { WireAddressDetails, WireTransaction } from "@/lib/api-client";
import { fromWireTx } from "@/lib/wire";

export type AddressNodeData = {
  kind: "address";
  address: string;
  loaded: boolean;
  clusterId: string | null;
  clusterLabel: string | null;
  clusterOrigin: ClusterOrigin | null;
  clusterProvider: string | null;
  color: string;
  /** Ranked labels (verified > user > provider confidence); [0] is the entity label. */
  labels: { name: string; category: EntityCategory; verified: boolean; source: string }[];
  entityId: string | null;
  balanceSats: string | null;
  txCount: number | null;
  hasGaps: boolean;
  exploring: boolean;
  /** Role in the most recent trace (source / target / terminal stop). */
  traceRole: "source" | "target" | "terminal" | null;
};

export type TxNodeData = {
  kind: "tx";
  txid: string;
  status: TxStatus;
  timestamp: number | null;
  confirmations: number | null;
  inputCount: number;
  outputCount: number;
  totalOutSats: string;
  feeSats: string | null;
  /** Distinct addresses of this tx that are not shown on the graph. */
  hiddenAddressCount: number;
};

export interface RenderNode {
  id: string;
  position: { x: number; y: number };
  data: AddressNodeData | TxNodeData;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
}

export type RenderEdgeKind = "input" | "output" | "projected";

export interface RenderEdge {
  id: string;
  source: string;
  target: string;
  kind: RenderEdgeKind;
  valueSats: string | null;
  txids: string[];
  mempool: boolean;
  bidirectional: boolean;
  selected: boolean;
  highlighted: boolean;
}

export interface RenderGraph {
  nodes: RenderNode[];
  edges: RenderEdge[];
}

export interface RenderInput {
  addresses: Record<string, WireAddressDetails>;
  graphAddresses: string[];
  transactions: Record<string, WireTransaction>;
  positions: Record<string, { x: number; y: number }>;
  viewMode: "bipartite" | "address";
  selectedId: string | null;
  highlighted: string[];
  hiddenClusters: string[];
  search: string;
  /** Addresses with an exploration in flight. */
  exploring?: string[];
  /** Which clustering colours nodes (default: provider). */
  colorMode?: ColorMode;
  /** Entity categories (or "unlabelled") whose addresses are hidden. */
  hiddenCategories?: (EntityCategory | "unlabelled")[];
  /** Dim every address outside this cluster. */
  soloCluster?: string | null;
  traceRoles?: Record<string, "source" | "target" | "terminal" | "intermediate">;
  /**
   * Path-only view: when set, only address nodes (`addr:…`) and transaction nodes (`tx:…`)
   * in this set are shown; everything else is hidden.
   */
  onlyNodeIds?: ReadonlySet<string> | null;
}

const aid = (a: string) => `addr:${a}`;
const tid = (t: string) => `tx:${t}`;

export function addressNodeData(address: string, details: WireAddressDetails | undefined, cluster: ClusterInfo | null): AddressNodeData {
  return {
    kind: "address",
    address,
    loaded: !!details && !(details as { partial?: boolean }).partial,
    clusterId: cluster?.id ?? null,
    clusterLabel: cluster?.label ?? null,
    clusterOrigin: cluster?.origin ?? null,
    clusterProvider: cluster?.provider ?? null,
    color: cluster?.color ?? NEUTRAL_CLUSTER_COLOR,
    labels: (details?.labels ?? []).map((l) => ({ name: l.name, category: l.category, verified: l.verifiedAt !== null, source: l.source })),
    entityId: details?.node.entityId ?? null,
    balanceSats: details?.node.balanceSats ?? null,
    txCount: details?.node.txCount ?? null,
    hasGaps: (details?.gaps.length ?? 0) > 0,
    exploring: false,
    traceRole: null,
  };
}

export function buildRenderGraph(input: RenderInput): RenderGraph {
  const hidden = new Set(input.hiddenClusters);
  const highlighted = new Set(input.highlighted);
  const exploring = new Set(input.exploring ?? []);
  const q = input.search.trim().toLowerCase();
  const view = computeClusterView(input.colorMode ?? "provider", input.addresses, input.graphAddresses, input.transactions);
  const hiddenCats = new Set(input.hiddenCategories ?? []);
  const only = input.onlyNodeIds ?? null;
  const visibleAddresses = input.graphAddresses.filter((a) => {
    if (only && !only.has(aid(a))) return false;
    const c = view.byAddress.get(a)?.id;
    if (c && hidden.has(c)) return false;
    const category = input.addresses[a]?.labels[0]?.category ?? "unlabelled";
    // Addresses whose details haven't loaded yet are never hidden by category.
    return !(input.addresses[a] && hiddenCats.has(category));
  });
  const visibleSet = new Set(visibleAddresses);
  const pos = (id: string) => input.positions[id] ?? { x: 0, y: 0 };
  const matchesSearch = (text: string) => !q || text.toLowerCase().includes(q);

  const nodes: RenderNode[] = visibleAddresses.map((a) => {
    const data = { ...addressNodeData(a, input.addresses[a], view.byAddress.get(a) ?? null), exploring: exploring.has(a), traceRole: traceRoleOf(input.traceRoles?.[a]) };
    const id = aid(a);
    const searchable = [a, data.clusterLabel ?? "", ...data.labels.map((l) => l.name)].join(" ");
    const outsideSolo = !!input.soloCluster && data.clusterId !== input.soloCluster;
    return { id, position: pos(id), data, selected: input.selectedId === id, highlighted: highlighted.has(id), dimmed: !matchesSearch(searchable) || outsideSolo };
  });

  const txs = Object.values(input.transactions).filter((t) => !only || only.has(tid(t.txid)));
  const edges: RenderEdge[] = [];

  if (input.viewMode === "bipartite") {
    for (const tx of txs) {
      const touches = [...tx.inputs.map((i) => i.address), ...tx.outputs.map((o) => o.address)].some((a) => a && visibleSet.has(a));
      if (!touches) continue;
      const id = tid(tx.txid);
      const totalOut = tx.outputs.reduce((s, o) => s + BigInt(o.valueSats), 0n);
      nodes.push({
        id,
        position: pos(id),
        data: {
          kind: "tx",
          txid: tx.txid,
          status: tx.status,
          timestamp: tx.timestamp,
          confirmations: tx.confirmations,
          inputCount: tx.inputs.length,
          outputCount: tx.outputs.length,
          totalOutSats: totalOut.toString(),
          feeSats: tx.feeSats,
          hiddenAddressCount: new Set(
            [...tx.inputs.map((i) => i.address), ...tx.outputs.map((o) => o.address)].filter((a): a is string => !!a && !visibleSet.has(a)),
          ).size,
        },
        selected: input.selectedId === id,
        highlighted: highlighted.has(id),
        dimmed: !matchesSearch(tx.txid),
      });
      // Aggregate per (address, role) to one edge, preserving the UTXO structure.
      const agg = new Map<string, { address: string; role: "input" | "output"; value: bigint | null }>();
      for (const i of tx.inputs) {
        if (!i.address || !visibleSet.has(i.address)) continue;
        const k = `in|${i.address}`;
        const prev = agg.get(k);
        const v = i.valueSats === null ? null : BigInt(i.valueSats);
        agg.set(k, { address: i.address, role: "input", value: prev ? (prev.value === null || v === null ? null : prev.value + v) : v });
      }
      for (const o of tx.outputs) {
        if (!o.address || !visibleSet.has(o.address)) continue;
        const k = `out|${o.address}`;
        const prev = agg.get(k);
        agg.set(k, { address: o.address, role: "output", value: (prev?.value ?? 0n) + BigInt(o.valueSats) });
      }
      for (const [k, e] of agg) {
        const edgeId = `${id}|${k}`;
        edges.push({
          id: edgeId,
          source: e.role === "input" ? aid(e.address) : id,
          target: e.role === "input" ? id : aid(e.address),
          kind: e.role,
          valueSats: e.value === null ? null : e.value.toString(),
          txids: [tx.txid],
          mempool: tx.status === "mempool",
          bidirectional: false,
          selected: input.selectedId === edgeId,
          highlighted: highlighted.has(edgeId),
        });
      }
    }
  } else {
    const projected = projectAddressEdges(txs.map(fromWireTx), visibleSet);
    for (const e of projected) {
      const edgeId = `proj|${e.sourceAddressId}|${e.targetAddressId}`;
      edges.push({
        id: edgeId,
        source: aid(e.sourceAddressId),
        target: aid(e.targetAddressId),
        kind: "projected",
        valueSats: e.totalValueSats.toString(),
        txids: e.transactionIds,
        mempool: e.transactionIds.some((t) => input.transactions[t]?.status === "mempool"),
        bidirectional: e.direction === "bidirectional",
        selected: input.selectedId === edgeId,
        highlighted: highlighted.has(edgeId),
      });
    }
  }
  return { nodes, edges };
}

function traceRoleOf(r: string | undefined): AddressNodeData["traceRole"] {
  return r === "source" || r === "target" || r === "terminal" ? r : null;
}
