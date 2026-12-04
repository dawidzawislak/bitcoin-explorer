/**
 * Cluster assignments for the current colour mode, shared by the graph renderer and the sidebar.
 * - provider: the first cluster assignment reported by attribution providers (priority order)
 * - local:    common-input-ownership over the transactions loaded in the graph
 * - none:     no clustering
 */
import { clusterColor, NEUTRAL_CLUSTER_COLOR } from "@/domain/cluster-colors";
import { inferCommonInputClusters, LOCAL_CIOH_CONFIDENCE, LOCAL_CIOH_HEURISTIC } from "@/domain/clustering";
import type { ClusterOrigin } from "@/domain/models";
import type { WireAddressDetails, WireTransaction } from "@/lib/api-client";
import { fromWireTx } from "@/lib/wire";

export type ColorMode = "provider" | "local" | "none";

export interface ClusterInfo {
  id: string;
  label: string | null;
  origin: ClusterOrigin;
  provider: string;
  heuristic: string | null;
  confidence: number;
  color: string;
  /** Members currently on the graph. */
  members: string[];
  /** Local clusters only: transactions that linked the members. */
  evidenceTxids: string[];
}

export interface ClusterView {
  byAddress: Map<string, ClusterInfo>;
  clusters: ClusterInfo[];
  /** Local mode: multi-input txs skipped as coinjoin-like. */
  skippedTxids: string[];
}

export function computeClusterView(
  mode: ColorMode,
  addresses: Readonly<Record<string, WireAddressDetails>>,
  graphAddresses: readonly string[],
  transactions: Readonly<Record<string, WireTransaction>>,
): ClusterView {
  const byAddress = new Map<string, ClusterInfo>();
  const onGraph = new Set(graphAddresses);
  let skippedTxids: string[] = [];
  if (mode === "provider") {
    const byId = new Map<string, ClusterInfo>();
    for (const a of graphAddresses) {
      const c = addresses[a]?.clusters[0]?.cluster;
      if (!c) continue;
      let info = byId.get(c.id);
      if (!info) {
        info = { id: c.id, label: c.label, origin: c.origin, provider: c.provider, heuristic: c.heuristic, confidence: c.confidence, color: clusterColor(c.id), members: [], evidenceTxids: [] };
        byId.set(c.id, info);
      }
      info.members.push(a);
      byAddress.set(a, info);
    }
  } else if (mode === "local") {
    const r = inferCommonInputClusters(Object.values(transactions).map(fromWireTx));
    skippedTxids = r.skipped.map((s) => s.txid);
    for (const c of r.clusters) {
      const members = c.addresses.filter((a) => onGraph.has(a));
      if (members.length === 0) continue;
      const info: ClusterInfo = {
        id: c.id,
        label: null,
        origin: "locally-inferred",
        provider: "local",
        heuristic: LOCAL_CIOH_HEURISTIC,
        confidence: LOCAL_CIOH_CONFIDENCE,
        color: clusterColor(c.id),
        members,
        evidenceTxids: c.evidenceTxids,
      };
      for (const m of members) byAddress.set(m, info);
    }
  }
  const clusters = [...new Set(byAddress.values())].sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id));
  return { byAddress, clusters, skippedTxids };
}

export { NEUTRAL_CLUSTER_COLOR };
