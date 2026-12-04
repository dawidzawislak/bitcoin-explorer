"use client";

import { create } from "zustand";
import type { ExploreDirection, TimeRangePreset } from "@/domain/explore";
import type { EntityCategory } from "@/domain/models";
import type { TraceNodeRole } from "@/domain/tracing";
import type { JobStatusResponse, WireAddressDetails, WireTraceResult, WireTransaction } from "@/lib/api-client";
import type { InvestigationFileV1 } from "@/features/export/investigation-file";

export type ViewMode = "bipartite" | "address";
/** Which clustering colours the nodes: provider-reported, locally inferred (CIOH), or none. */
export type ColorMode = "provider" | "local" | "none";
export type CategoryFilter = EntityCategory | "unlabelled";

export type Selection =
  | { kind: "address"; id: string }
  | { kind: "tx"; id: string }
  | { kind: "edge"; id: string; txids: string[] }
  | null;

export type BottomTab = "address" | "transactions" | "transaction" | "cluster" | "exploration" | "trace" | "providers";

export interface TraceRun {
  jobId: string;
  /** One-line description of the request (sources, direction, depth, stops). */
  summary: string;
  direction: "incoming" | "outgoing" | "both";
  job: JobStatusResponse | null;
  result: WireTraceResult | null;
  error: string | null;
  applied: boolean;
}

/** Exploration filters as edited in the UI (strings for form inputs; converted on submit). */
export interface ExploreFilterForm {
  timeRange: TimeRangePreset;
  /** yyyy-mm-dd (UTC) for the custom range */
  customFrom: string;
  customTo: string;
  /** BTC decimal strings, empty = no bound */
  minAmountBtc: string;
  maxAmountBtc: string;
  minConfirmations: string;
  maxTransactions: number;
  includeMempool: boolean;
  excludeKnownEntities: boolean;
}

export const DEFAULT_EXPLORE_FILTERS: ExploreFilterForm = {
  timeRange: "all",
  customFrom: "",
  customTo: "",
  minAmountBtc: "",
  maxAmountBtc: "",
  minConfirmations: "",
  maxTransactions: 25,
  includeMempool: true,
  excludeKnownEntities: false,
};

export interface ExplorationRecord {
  id: number;
  address: string;
  direction: ExploreDirection;
  at: number;
  addedTxids: string[];
  addedAddresses: string[];
  matched: number;
  scanned: number;
  pagesFetched: number;
  truncated: boolean;
  stoppedAtDateFrom: boolean;
  excluded: { address: string; reason: string }[];
  /** Counterparties left off the graph by the per-exploration node cap. */
  cappedAddresses: number;
  /** Known-entity checks that were skipped (budget) or failed (rate limit / provider error). */
  labelChecksIncomplete: number;
  providers: string[];
  filtersSummary: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface InvestigationState {
  /** Address details keyed by canonical address. */
  /** `partial`: only clusters/labels are known yet (from the batch attribution call), no chain data. */
  addresses: Record<string, WireAddressDetails & { partial?: boolean }>;
  /** Addresses that are on the graph (subset of `addresses` keys; may also contain placeholders). */
  graphAddresses: string[];
  /** Transactions on the graph, keyed by txid (deduplicated). */
  transactions: Record<string, WireTransaction>;
  /** Node positions keyed by graph node id (`addr:<address>` / `tx:<txid>`). */
  positions: Record<string, Position>;
  selection: Selection;
  /** Last selected address; the Address/Transactions tabs follow it even while a tx is selected. */
  focusedAddress: string | null;
  highlighted: string[];
  viewMode: ViewMode;
  bottomTab: BottomTab;
  hiddenClusters: string[];
  exploreFilters: ExploreFilterForm;
  /** Addresses currently being explored (spinner / disable). */
  exploring: string[];
  explorations: ExplorationRecord[];
  focusedCluster: string | null;
  colorMode: ColorMode;
  /** Entity categories whose addresses are hidden from the graph. */
  hiddenCategories: CategoryFilter[];
  /** When set, addresses outside this cluster are dimmed. */
  soloCluster: string | null;
  traces: TraceRun[];
  /** Roles from the most recently applied trace (badges on nodes). */
  traceRoles: Record<string, TraceNodeRole>;
  /**
   * When set, the graph only shows addresses/transactions on the paths of that trace
   * (all paths, or one path by index).
   */
  pathFocus: { jobId: string; pathIndex: number | null } | null;
  /** Request to fit the viewport to these node ids (nonce changes on every request). */
  viewportFocus: { ids: string[]; nonce: number } | null;
  /** Re-run the automatic layout whenever the set of visible nodes changes. */
  autoLayout: boolean;
  /** Project the investigation belongs to (snapshots are saved there). */
  currentProject: { id: string; name: string } | null;
  /** Most recent snapshot saved or opened in this session. */
  lastSnapshot: { id: string; name: string; at: number } | null;
  /** Autosave status (local browser draft + project autosave on the server). */
  saveStatus: { localAt: number | null; serverAt: number | null; serverPending: boolean; error: string | null; draftTooLarge: boolean };

  upsertAddress(details: WireAddressDetails): void;
  /** Merges batch attribution (clusters/labels) — creates partial entries for unknown addresses. */
  upsertAttribution(results: Record<string, { clusters: WireAddressDetails["clusters"]; labels: WireAddressDetails["labels"]; entityId: string | null }>): void;
  addAddressToGraph(address: string, position?: Position): void;
  removeAddress(address: string): void;
  /** Returns txids and addresses that were newly added. */
  addTransactions(txs: WireTransaction[], anchor?: string, options?: { skipAddresses?: string[] }): { addedTxids: string[]; addedAddresses: string[] };
  removeTransaction(txid: string): void;
  setPositions(updates: Record<string, Position>): void;
  select(sel: Selection, tab?: BottomTab): void;
  setHighlighted(ids: string[]): void;
  setViewMode(mode: ViewMode): void;
  setBottomTab(tab: BottomTab): void;
  toggleCluster(clusterId: string): void;
  setExploreFilters(patch: Partial<ExploreFilterForm>): void;
  setExploring(address: string, on: boolean): void;
  recordExploration(rec: Omit<ExplorationRecord, "id">): void;
  focusCluster(clusterId: string | null): void;
  setColorMode(mode: ColorMode): void;
  toggleCategory(category: CategoryFilter): void;
  setSoloCluster(clusterId: string | null): void;
  upsertTrace(jobId: string, patch: Partial<TraceRun>): void;
  setPathFocus(focus: { jobId: string; pathIndex: number | null } | null): void;
  focusViewport(ids: string[]): void;
  setAutoLayout(on: boolean): void;
  setCurrentProject(p: { id: string; name: string } | null, snapshot?: { id: string; name: string; at: number } | null): void;
  setSaveStatus(patch: Partial<InvestigationState["saveStatus"]>): void;
  /** Replaces the whole investigation with a validated investigation file (import / snapshot). */
  loadInvestigation(file: InvestigationFileV1): void;
  /** Merges a trace result into the graph with a depth-column layout. Returns new addresses. */
  applyTraceResult(jobId: string): string[];
  reset(): void;
}

export const addrNodeId = (address: string) => `addr:${address}`;
export const txNodeId = (txid: string) => `tx:${txid}`;

/** Approximate node footprint used for collision-free placement. */
const SLOT = { w: 250, h: 100 };

/** Returns `desired`, moved down until it does not overlap any existing node. */
export function freeSlot(positions: Record<string, Position>, desired: Position): Position {
  const taken = Object.values(positions);
  let p = { ...desired };
  for (let i = 0; i < 200; i++) {
    if (!taken.some((q) => Math.abs(q.x - p.x) < SLOT.w && Math.abs(q.y - p.y) < SLOT.h)) return p;
    p = { x: p.x, y: p.y + SLOT.h };
  }
  return p;
}

/** Prefers complete > confirmed > fresher (mirrors domain/graph.preferTransaction on wire objects). */
function preferWire(a: WireTransaction, b: WireTransaction): WireTransaction {
  if (a.complete !== b.complete) return a.complete ? a : b;
  if (a.status !== b.status) return a.status === "confirmed" ? a : b;
  return b.provenance.fetchedAt >= a.provenance.fetchedAt ? b : a;
}


export const useInvestigation = create<InvestigationState>()((set) => ({
  addresses: {},
  graphAddresses: [],
  transactions: {},
  positions: {},
  selection: null,
  focusedAddress: null,
  highlighted: [],
  viewMode: "bipartite",
  bottomTab: "address",
  hiddenClusters: [],
  exploreFilters: DEFAULT_EXPLORE_FILTERS,
  exploring: [],
  explorations: [],
  focusedCluster: null,
  colorMode: "provider",
  hiddenCategories: [],
  soloCluster: null,
  traces: [],
  traceRoles: {},
  pathFocus: null,
  viewportFocus: null,
  autoLayout: true,
  currentProject: null,
  lastSnapshot: null,
  saveStatus: { localAt: null, serverAt: null, serverPending: false, error: null, draftTooLarge: false },

  upsertAddress: (details) => set((s) => ({ addresses: { ...s.addresses, [details.node.address]: details } })),
  upsertAttribution: (results) =>
    set((s) => {
      const addresses = { ...s.addresses };
      for (const [address, r] of Object.entries(results)) {
        const existing = addresses[address];
        if (existing) {
          addresses[address] = { ...existing, clusters: r.clusters, labels: r.labels, node: { ...existing.node, labels: r.labels, entityId: r.entityId, clusterId: r.clusters[0]?.cluster.id ?? null } };
        } else {
          addresses[address] = {
            partial: true,
            node: {
              id: `mainnet:${address}`,
              address,
              network: "mainnet",
              clusterId: r.clusters[0]?.cluster.id ?? null,
              entityId: r.entityId,
              labels: r.labels,
              balanceSats: null,
              totalReceivedSats: null,
              totalSentSats: null,
              txCount: null,
              mempoolBalanceDeltaSats: null,
              firstSeenAt: null,
              lastSeenAt: null,
            },
            info: null,
            clusters: r.clusters,
            labels: r.labels,
            gaps: [],
          };
        }
      }
      return { addresses };
    }),

  addAddressToGraph: (address, position) =>
    set((s) => {
      if (s.graphAddresses.includes(address)) return s;
      const id = addrNodeId(address);
      return {
        graphAddresses: [...s.graphAddresses, address],
        positions: s.positions[id] ? s.positions : { ...s.positions, [id]: position ?? freeSlot(s.positions, { x: 0, y: 0 }) },
      };
    }),

  removeAddress: (address) =>
    set((s) => {
      const positions = { ...s.positions };
      delete positions[addrNodeId(address)];
      // Drop transactions that no longer touch any remaining graph address.
      const remaining = new Set(s.graphAddresses.filter((a) => a !== address));
      const transactions = Object.fromEntries(
        Object.entries(s.transactions).filter(([, tx]) =>
          [...tx.inputs.map((i) => i.address), ...tx.outputs.map((o) => o.address)].some((a) => a && remaining.has(a)),
        ),
      );
      for (const txid of Object.keys(s.transactions)) if (!transactions[txid]) delete positions[txNodeId(txid)];
      return {
        graphAddresses: [...remaining],
        transactions,
        positions,
        selection: s.selection?.kind === "address" && s.selection.id === address ? null : s.selection,
        focusedAddress: s.focusedAddress === address ? null : s.focusedAddress,
      };
    }),

  /**
   * Adds transactions (dedup by txid) and every address they touch. Never removes
   * existing nodes. New nodes are laid out around `anchor` (inputs left, outputs right).
   */
  addTransactions: (txs, anchor, options) => {
    const added = { addedTxids: [] as string[], addedAddresses: [] as string[] };
    const skip = new Set(options?.skipAddresses ?? []);
    set((s) => {
      const transactions = { ...s.transactions };
      const positions = { ...s.positions };
      const graphAddresses = [...s.graphAddresses];
      const onGraph = new Set(graphAddresses);
      const anchorPos = anchor ? positions[addrNodeId(anchor)] : undefined;
      let newTxCount = 0;
      for (const tx of txs) {
        const prev = transactions[tx.txid];
        transactions[tx.txid] = prev ? preferWire(prev, tx) : tx;
        if (!prev) added.addedTxids.push(tx.txid);
        const tid = txNodeId(tx.txid);
        const base = anchorPos ?? { x: 0, y: 0 };
        const anchorIsInput = anchor ? tx.inputs.some((i) => i.address === anchor) : true;
        if (!positions[tid]) {
          positions[tid] = freeSlot(positions, { x: base.x + (anchorIsInput ? 300 : -300), y: base.y + newTxCount * SLOT.h });
          newTxCount++;
        }
        const tpos = positions[tid];
        const place = (addrs: string[], side: -1 | 1) => {
          addrs.forEach((a, i) => {
            if (onGraph.has(a) || skip.has(a)) return;
            onGraph.add(a);
            graphAddresses.push(a);
            added.addedAddresses.push(a);
            positions[addrNodeId(a)] ??= freeSlot(positions, { x: tpos.x + side * 300, y: tpos.y + (i - (addrs.length - 1) / 2) * SLOT.h });
          });
        };
        place(tx.inputs.map((i) => i.address).filter((a): a is string => !!a), -1);
        place(tx.outputs.map((o) => o.address).filter((a): a is string => !!a), 1);
      }
      return { transactions, positions, graphAddresses };
    });
    return added;
  },

  removeTransaction: (txid) =>
    set((s) => {
      const transactions = { ...s.transactions };
      delete transactions[txid];
      const positions = { ...s.positions };
      delete positions[txNodeId(txid)];
      return { transactions, positions, selection: s.selection?.kind === "tx" && s.selection.id === txid ? null : s.selection };
    }),

  setPositions: (updates) => set((s) => ({ positions: { ...s.positions, ...updates } })),
  select: (selection, tab) =>
    set((s) => ({
      selection,
      focusedAddress: selection?.kind === "address" ? selection.id : s.focusedAddress,
      bottomTab: tab ?? s.bottomTab,
    })),
  setHighlighted: (highlighted) => set({ highlighted }),
  setViewMode: (viewMode) => set({ viewMode }),
  setBottomTab: (bottomTab) => set({ bottomTab }),
  toggleCluster: (clusterId) =>
    set((s) => ({
      hiddenClusters: s.hiddenClusters.includes(clusterId) ? s.hiddenClusters.filter((c) => c !== clusterId) : [...s.hiddenClusters, clusterId],
    })),
  setExploreFilters: (patch) => set((s) => ({ exploreFilters: { ...s.exploreFilters, ...patch } })),
  setExploring: (address, on) =>
    set((s) => ({ exploring: on ? [...new Set([...s.exploring, address])] : s.exploring.filter((a) => a !== address) })),
  recordExploration: (rec) =>
    set((s) => ({ explorations: [{ ...rec, id: (s.explorations[0]?.id ?? 0) + 1 }, ...s.explorations].slice(0, 50) })),
  focusCluster: (focusedCluster) => set({ focusedCluster, bottomTab: "cluster" }),
  setColorMode: (colorMode) => set({ colorMode, soloCluster: null, hiddenClusters: [] }),
  toggleCategory: (c) =>
    set((s) => ({ hiddenCategories: s.hiddenCategories.includes(c) ? s.hiddenCategories.filter((x) => x !== c) : [...s.hiddenCategories, c] })),
  setSoloCluster: (soloCluster) => set({ soloCluster }),
  upsertTrace: (jobId, patch) =>
    set((s) => {
      const existing = s.traces.find((t) => t.jobId === jobId);
      if (existing) return { traces: s.traces.map((t) => (t.jobId === jobId ? { ...t, ...patch } : t)) };
      const run: TraceRun = { jobId, summary: "", direction: "outgoing", job: null, result: null, error: null, applied: false, ...patch };
      return { traces: [run, ...s.traces].slice(0, 20) };
    }),
  setPathFocus: (pathFocus) => set({ pathFocus }),
  setAutoLayout: (autoLayout) => set({ autoLayout }),
  setSaveStatus: (patch) => set((s) => ({ saveStatus: { ...s.saveStatus, ...patch } })),
  setCurrentProject: (currentProject, snapshot) => set((s) => ({ currentProject, lastSnapshot: snapshot === undefined ? s.lastSnapshot : snapshot })),
  loadInvestigation: (f) => {
    const traces: TraceRun[] = f.traces.map((t) => ({ jobId: t.jobId, summary: t.summary, direction: t.direction, job: null, result: t.result, error: null, applied: true }));
    const latest = traces[0]?.result;
    set({
      addresses: { ...f.addresses },
      graphAddresses: [...f.graph.addresses],
      transactions: { ...f.transactions },
      positions: { ...f.graph.positions },
      viewMode: f.graph.viewMode,
      colorMode: f.graph.colorMode,
      hiddenClusters: [...f.graph.hiddenClusters],
      hiddenCategories: f.graph.hiddenCategories as CategoryFilter[],
      traces,
      traceRoles: latest ? Object.fromEntries(latest.addresses.filter((a) => a.role !== "intermediate").map((a) => [a.address, a.role])) : {},
      explorations: f.explorations,
      selection: null,
      focusedAddress: null,
      highlighted: [],
      soloCluster: null,
      pathFocus: null,
      focusedCluster: null,
      exploring: [],
      // Keep the saved layout: don't auto-arrange the restored graph.
      autoLayout: false,
    });
  },
  focusViewport: (ids) => set((s) => ({ viewportFocus: { ids, nonce: (s.viewportFocus?.nonce ?? 0) + 1 } })),
  applyTraceResult: (jobId) => {
    const added: string[] = [];
    set((s) => {
      const run = s.traces.find((t) => t.jobId === jobId);
      if (!run?.result) return s;
      const r = run.result;
      const positions = { ...s.positions };
      const graphAddresses = [...s.graphAddresses];
      const onGraph = new Set(graphAddresses);
      const traced = new Set(r.addresses.map((a) => a.address));
      // Depth columns: downstream to the right for outgoing traces, upstream to the left for incoming.
      const sign = run.direction === "incoming" ? -1 : 1;
      const firstSource = r.addresses.find((a) => a.role === "source");
      const origin = (firstSource && positions[addrNodeId(firstSource.address)]) || freeSlot(positions, { x: 0, y: 0 });
      const COL = 560;
      const byDepth = new Map<number, string[]>();
      for (const a of r.addresses) byDepth.set(a.depth, [...(byDepth.get(a.depth) ?? []), a.address]);
      for (const [depth, list] of [...byDepth.entries()].sort((x, y) => x[0] - y[0])) {
        list.forEach((address, i) => {
          if (!onGraph.has(address)) {
            onGraph.add(address);
            graphAddresses.push(address);
            added.push(address);
          }
          positions[addrNodeId(address)] ??= freeSlot(positions, { x: origin.x + sign * depth * COL, y: origin.y + (i - (list.length - 1) / 2) * SLOT.h });
        });
      }
      // Transactions sit between the traced addresses they connect; untraced addresses are not added.
      const transactions = { ...s.transactions };
      for (const tx of r.transactions) {
        const prev = transactions[tx.txid];
        transactions[tx.txid] = prev ? preferWire(prev, tx) : tx;
        const tid = txNodeId(tx.txid);
        if (positions[tid]) continue;
        const pts = [...tx.inputs.map((i) => i.address), ...tx.outputs.map((o) => o.address)]
          .filter((a): a is string => !!a && traced.has(a))
          .map((a) => positions[addrNodeId(a)]);
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length) };
        positions[tid] = freeSlot(positions, Number.isFinite(mid.x) ? mid : origin);
      }
      const traceRoles = Object.fromEntries(r.addresses.filter((a) => a.role !== "intermediate").map((a) => [a.address, a.role]));
      return {
        positions,
        graphAddresses,
        transactions,
        traceRoles,
        traces: s.traces.map((t) => (t.jobId === jobId ? { ...t, applied: true } : t)),
      };
    });
    return added;
  },
  reset: () =>
    set({ addresses: {}, graphAddresses: [], transactions: {}, positions: {}, selection: null, focusedAddress: null, highlighted: [], hiddenClusters: [], explorations: [], exploring: [], focusedCluster: null, hiddenCategories: [], soloCluster: null, traces: [], traceRoles: {}, pathFocus: null, viewportFocus: null }),
}));

export const getInvestigation = () => useInvestigation.getState();
