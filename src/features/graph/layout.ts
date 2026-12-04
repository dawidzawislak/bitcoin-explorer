/**
 * Automatic graph layout (renderer-agnostic, pure).
 *
 * Layered left→right layout with dagre, following fund flow: in the bipartite view
 * input addresses → transaction → output addresses; in the address view source → target.
 * Returns top-left positions keyed by node id.
 */
import dagre from "@dagrejs/dagre";

export const NODE_SIZE = {
  address: { width: 220, height: 84 },
  tx: { width: 150, height: 64 },
} as const;

export interface LayoutNode {
  id: string;
  kind: "address" | "tx";
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface LayoutOptions {
  /** Horizontal gap between layers. */
  rankSep?: number;
  /** Vertical gap between nodes in a layer. */
  nodeSep?: number;
}

export function computeLayout(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], options: LayoutOptions = {}): Record<string, { x: number; y: number }> {
  if (nodes.length === 0) return {};
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: "LR", ranksep: options.rankSep ?? 110, nodesep: options.nodeSep ?? 28, marginx: 20, marginy: 20, ranker: "network-simplex" });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(nodes.map((n) => n.id));
  // Deterministic order → deterministic layout.
  for (const n of [...nodes].sort((a, b) => a.id.localeCompare(b.id))) g.setNode(n.id, { ...NODE_SIZE[n.kind] });
  edges
    .filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
    .forEach((e, i) => g.setEdge(e.source, e.target, {}, `e${i}`));
  dagre.layout(g);
  const out: Record<string, { x: number; y: number }> = {};
  for (const n of nodes) {
    const p = g.node(n.id) as { x: number; y: number } | undefined;
    if (!p) continue;
    const size = NODE_SIZE[n.kind];
    out[n.id] = { x: Math.round(p.x - size.width / 2), y: Math.round(p.y - size.height / 2) };
  }
  return out;
}
