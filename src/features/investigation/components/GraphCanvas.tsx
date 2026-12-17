"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ExternalLink, Info, ListTree, Network, LayoutDashboard, Route, SlidersHorizontal, Trash2, Workflow } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { computeLayout } from "@/features/graph/layout";
import { buildRenderGraph } from "@/features/graph/render-model";
import { ReactFlowGraph } from "@/features/graph/react-flow/ReactFlowGraph";
import { cn } from "@/lib/utils";
import { exploreAddress, nodeIdToRef } from "../actions";
import { summarizeFilters } from "../explore-request";
import { tracePathHighlightIds } from "../trace-actions";
import { useInvestigation } from "../store";
import { EXTERNAL_EXPLORER } from "./BottomPanel";
import { ExploreDialog, PathDialog } from "./Dialogs";
import { TraceDialog } from "./TraceDialog";

interface MenuState {
  nodeId: string;
  x: number;
  y: number;
}

type DialogState = { kind: "explore"; address: string } | { kind: "path"; address: string } | { kind: "trace"; address: string } | null;

const MENU_W = 256;
const MENU_H = 390;

function NodeMenu({ menu, onClose, openDialog }: { menu: MenuState; onClose(): void; openDialog(d: DialogState): void }) {
  const ref = nodeIdToRef(menu.nodeId);
  const filters = useInvestigation((s) => s.exploreFilters);
  const clusterId = useInvestigation((s) => (ref.kind === "address" ? (s.addresses[ref.id]?.clusters[0]?.cluster.id ?? null) : null));
  const exploring = useInvestigation((s) => s.exploring.includes(ref.id));
  const s = useInvestigation.getState();
  const item = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted disabled:pointer-events-none disabled:opacity-40";
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const left = Math.min(menu.x, window.innerWidth - MENU_W - 8);
  const top = Math.min(menu.y, window.innerHeight - MENU_H - 8);
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div className="fixed z-50 rounded-md border border-border bg-popover p-1 shadow-xl" style={{ left, top, width: MENU_W }} role="menu" data-testid="node-menu">
        <div className="truncate px-2 py-1 font-mono text-[10px] text-muted-foreground">{ref.id}</div>
        {ref.kind === "address" ? (
          <>
            <div className="px-2 pt-1 text-[10px] uppercase tracking-wider text-muted-foreground">Explore</div>
            <button role="menuitem" className={item} disabled={exploring} onClick={run(() => exploreAddress(ref.id, "incoming"))}>
              <ArrowDownLeft className="size-3.5 text-green-400" /> Explore incoming transactions
            </button>
            <button role="menuitem" className={item} disabled={exploring} onClick={run(() => exploreAddress(ref.id, "outgoing"))}>
              <ArrowUpRight className="size-3.5 text-red-400" /> Explore outgoing transactions
            </button>
            <button role="menuitem" className={item} disabled={exploring} onClick={run(() => exploreAddress(ref.id, "both"))}>
              <ArrowLeftRight className="size-3.5" /> Explore both directions
            </button>
            <button role="menuitem" className={item} disabled={exploring} onClick={run(() => openDialog({ kind: "explore", address: ref.id }))}>
              <SlidersHorizontal className="size-3.5" /> Explore with filters…
            </button>
            <div className="truncate px-2 pb-1 text-[10px] text-muted-foreground" title={summarizeFilters(filters)}>
              {exploring ? "Exploring…" : summarizeFilters(filters)}
            </div>
            <div className="my-1 h-px bg-border" />
            <button role="menuitem" className={item} disabled={!clusterId} onClick={run(() => clusterId && s.focusCluster(clusterId))}>
              <Network className="size-3.5" /> Show cluster addresses
            </button>
            <button role="menuitem" className={item} onClick={run(() => openDialog({ kind: "trace", address: ref.id }))}>
              <Workflow className="size-3.5" /> Trace from this address…
            </button>
            <button role="menuitem" className={item} onClick={run(() => openDialog({ kind: "path", address: ref.id }))}>
              <Route className="size-3.5" /> Find path to another address…
            </button>
            <button role="menuitem" className={item} onClick={run(() => s.select({ kind: "address", id: ref.id }, "address"))}>
              <Info className="size-3.5" /> Show address details
            </button>
            <button role="menuitem" className={item} onClick={run(() => s.select({ kind: "address", id: ref.id }, "transactions"))}>
              <ListTree className="size-3.5" /> List transactions
            </button>
            <a role="menuitem" className={item} href={EXTERNAL_EXPLORER.address(ref.id)} target="_blank" rel="noreferrer" onClick={onClose}>
              <ExternalLink className="size-3.5" /> Open external blockchain explorer
            </a>
            <div className="my-1 h-px bg-border" />
            <button role="menuitem" className={cn(item, "text-red-400")} onClick={run(() => s.removeAddress(ref.id))}>
              <Trash2 className="size-3.5" /> Remove from graph
            </button>
          </>
        ) : (
          <>
            <button role="menuitem" className={item} onClick={run(() => s.select({ kind: "tx", id: ref.id }, "transaction"))}>
              <Info className="size-3.5" /> Show transaction details
            </button>
            <a role="menuitem" className={item} href={EXTERNAL_EXPLORER.tx(ref.id)} target="_blank" rel="noreferrer" onClick={onClose}>
              <ExternalLink className="size-3.5" /> Open external blockchain explorer
            </a>
            <button role="menuitem" className={cn(item, "text-red-400")} onClick={run(() => s.removeTransaction(ref.id))}>
              <Trash2 className="size-3.5" /> Remove from graph
            </button>
          </>
        )}
      </div>
    </>
  );
}

export function GraphCanvas({
  search,
  onExportGraphReady,
}: {
  search: string;
  onExportGraphReady?: import("@/features/graph/renderer").GraphRendererProps["onExportGraphReady"];
}) {
  const addresses = useInvestigation((s) => s.addresses);
  const graphAddresses = useInvestigation((s) => s.graphAddresses);
  const transactions = useInvestigation((s) => s.transactions);
  const positions = useInvestigation((s) => s.positions);
  const selection = useInvestigation((s) => s.selection);
  const highlighted = useInvestigation((s) => s.highlighted);
  const viewMode = useInvestigation((s) => s.viewMode);
  const hiddenClusters = useInvestigation((s) => s.hiddenClusters);
  const exploring = useInvestigation((s) => s.exploring);
  const colorMode = useInvestigation((s) => s.colorMode);
  const hiddenCategories = useInvestigation((s) => s.hiddenCategories);
  const soloCluster = useInvestigation((s) => s.soloCluster);
  const traceRoles = useInvestigation((s) => s.traceRoles);
  const pathFocus = useInvestigation((s) => s.pathFocus);
  const traces = useInvestigation((s) => s.traces);
  const viewportFocus = useInvestigation((s) => s.viewportFocus);

  // Path-only view: node ids on the focused trace's paths (+ its sources).
  const focusRun = pathFocus ? traces.find((t) => t.jobId === pathFocus.jobId) : undefined;
  const onlyNodeIds = useMemo(() => {
    const r = focusRun?.result;
    if (!pathFocus || !r) return null;
    const paths = pathFocus.pathIndex === null ? r.paths : r.paths.slice(pathFocus.pathIndex, pathFocus.pathIndex + 1);
    const ids = new Set(paths.flatMap((p) => tracePathHighlightIds(p.steps)));
    if (pathFocus.pathIndex === null) for (const a of r.addresses) if (a.role === "source") ids.add(`addr:${a.address}`);
    return ids;
  }, [pathFocus, focusRun]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  const selectedId = selection ? (selection.kind === "address" ? `addr:${selection.id}` : selection.kind === "tx" ? `tx:${selection.id}` : selection.id) : null;

  const graph = useMemo(
    () =>
      buildRenderGraph({
        addresses,
        graphAddresses,
        transactions,
        positions,
        viewMode,
        selectedId,
        highlighted,
        hiddenClusters,
        search,
        exploring,
        colorMode,
        hiddenCategories,
        soloCluster,
        traceRoles,
        onlyNodeIds,
      }),
    [addresses, graphAddresses, transactions, positions, viewMode, selectedId, highlighted, hiddenClusters, search, exploring, colorMode, hiddenCategories, soloCluster, traceRoles, onlyNodeIds],
  );

  const autoLayout = useInvestigation((st) => st.autoLayout);
  const graphRef = useRef(graph);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

  /** Lays out the currently visible nodes and fits the viewport to them. */
  const runLayout = () => {
    const g = graphRef.current;
    if (g.nodes.length === 0) return;
    const positions = computeLayout(
      g.nodes.map((n) => ({ id: n.id, kind: n.data.kind })),
      g.edges,
    );
    const st = useInvestigation.getState();
    st.setPositions(positions);
    st.focusViewport(Object.keys(positions));
  };

  // Auto layout: re-run whenever the SET of visible nodes changes (not on drags).
  const nodeKey = useMemo(() => graph.nodes.map((n) => n.id).sort().join("|"), [graph.nodes]);
  useEffect(() => {
    if (autoLayout && nodeKey) runLayout();
  }, [nodeKey, autoLayout]);

  const s = useInvestigation.getState;
  return (
    <div className="relative min-h-0 flex-1" data-testid="graph-canvas">
      {graph.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="max-w-sm text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No addresses yet</p>
            <p className="mt-1">Add a Bitcoin address in the sidebar, then right-click it to explore its transactions.</p>
          </div>
        </div>
      )}
      <ReactFlowGraph
        graph={graph}
        fitViewToken={graph.nodes.length /* re-fit when nodes are added/removed */}
        focusNodes={viewportFocus}
        onExportGraphReady={onExportGraphReady}
        onNodeClick={(id) => {
          const ref = nodeIdToRef(id);
          s().select(ref.kind === "address" ? { kind: "address", id: ref.id } : { kind: "tx", id: ref.id }, ref.kind === "address" ? "address" : "transaction");
        }}
        onNodeContextMenu={(nodeId, p) => setMenu({ nodeId, x: p.x, y: p.y })}
        onEdgeClick={(edgeId) => {
          const e = graph.edges.find((x) => x.id === edgeId);
          if (e) s().select({ kind: "edge", id: edgeId, txids: e.txids }, "transaction");
        }}
        onPaneClick={() => s().select(null)}
        onNodesMoved={(p) => s().setPositions(p)}
      />
      {pathFocus && (
        <div
          className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md border border-amber-500/40 bg-background/90 px-3 py-1.5 text-xs shadow"
          data-testid="path-focus-banner"
        >
          <Route className="size-3.5 text-amber-400" />
          <span>
            {pathFocus.pathIndex === null
              ? `Showing only trace paths (source → target / stop) · ${graph.nodes.length} nodes`
              : `Showing one trace path · ${graph.nodes.length} nodes`}
          </span>
          <button className="font-medium text-primary hover:underline" onClick={() => s().setPathFocus(null)}>
            Show all
          </button>
        </div>
      )}
      {graph.nodes.length > 0 && (
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-md border border-border bg-background/90 px-2 py-1 text-xs shadow" data-testid="layout-toolbar">
          <button className="flex items-center gap-1 font-medium hover:text-primary" onClick={runLayout} title="Arrange visible nodes left → right by fund flow">
            <LayoutDashboard className="size-3.5" /> Auto layout
          </button>
          <label className="flex items-center gap-1 text-muted-foreground" title="Re-arrange automatically when nodes are added or removed">
            <input type="checkbox" className="accent-primary" checked={autoLayout} onChange={(e) => s().setAutoLayout(e.target.checked)} />
            on change
          </label>
        </div>
      )}
      {menu && <NodeMenu menu={menu} onClose={() => setMenu(null)} openDialog={setDialog} />}
      {dialog?.kind === "explore" && <ExploreDialog address={dialog.address} onClose={() => setDialog(null)} />}
      {dialog?.kind === "path" && <PathDialog from={dialog.address} onClose={() => setDialog(null)} />}
      {dialog?.kind === "trace" && <TraceDialog initialSources={[dialog.address]} onClose={() => setDialog(null)} />}
    </div>
  );
}
