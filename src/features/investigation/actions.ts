"use client";

import { toast } from "sonner";
import { validateBitcoinAddress } from "@/domain/address";
import type { ExploreDirection } from "@/domain/explore";
import { findShortestPath, type GraphPath } from "@/domain/graph";
import { api, ApiClientError } from "@/lib/api-client";
import { fromWireTx } from "@/lib/wire";
import { buildExploreBody, FilterFormError, summarizeFilters } from "./explore-request";
import { addrNodeId, type ExploreFilterForm, getInvestigation, txNodeId } from "./store";

// ---------------------------------------------------------------------------
// Address details loading (throttled: attribution providers have low rate limits)
// ---------------------------------------------------------------------------

const DETAIL_CONCURRENCY = 2;
const inflight = new Map<string, Promise<void>>();
const waiting: Array<() => void> = [];
let active = 0;

function acquireSlot(): Promise<void> {
  if (active < DETAIL_CONCURRENCY) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(() => (active++, resolve())));
}

function releaseSlot() {
  active--;
  waiting.shift()?.();
}

/** Fetches (or refreshes) address details into the store. Deduplicated and concurrency-limited. */
export function loadAddressDetails(address: string, { quiet = false } = {}): Promise<void> {
  const existing = inflight.get(address);
  if (existing) return existing;
  const p = acquireSlot()
    .then(() => api.getAddress(address))
    .then((d) => getInvestigation().upsertAddress(d))
    .catch((e) => {
      if (!quiet) toast.error(`Could not load ${address.slice(0, 12)}…`, { description: (e as Error).message });
    })
    .finally(() => {
      releaseSlot();
      inflight.delete(address);
    });
  inflight.set(address, p);
  return p;
}

const ATTRIBUTION_BATCH = 500;

/**
 * New addresses: first one batch request for clusters/labels (colours and entity labels show up
 * quickly), then chain details (balances) per address in the background queue.
 */
export function loadMissingDetails(addresses: Iterable<string>) {
  const known = getInvestigation().addresses;
  const missing = [...new Set(addresses)].filter((a) => !known[a]);
  if (missing.length === 0) return;
  void (async () => {
    for (let i = 0; i < missing.length; i += ATTRIBUTION_BATCH) {
      try {
        const { results } = await api.attribution(missing.slice(i, i + ATTRIBUTION_BATCH));
        getInvestigation().upsertAttribution(results);
      } catch {
        // Fall back to per-address loading below.
      }
    }
    for (const a of missing) void loadAddressDetails(a, { quiet: true });
  })();
}

// ---------------------------------------------------------------------------
// Adding data
// ---------------------------------------------------------------------------

/** Validates client-side, resolves via API, and places the address on the graph. */
export async function addAddress(raw: string): Promise<boolean> {
  const v = validateBitcoinAddress(raw);
  if (!v.valid) {
    toast.error("Invalid Bitcoin address", { description: v.reason });
    return false;
  }
  if (v.network !== "mainnet") {
    toast.error("Only mainnet addresses are supported");
    return false;
  }
  const s = getInvestigation();
  if (s.graphAddresses.includes(v.address)) {
    s.select({ kind: "address", id: v.address }, "address");
    toast.info("Address already on the graph");
    return true;
  }
  try {
    const details = await api.addAddress(v.address);
    s.upsertAddress(details);
    s.addAddressToGraph(v.address);
    s.select({ kind: "address", id: v.address }, "address");
    if (details.gaps.length) {
      toast.warning("Some data is unavailable", { description: details.gaps.map((g) => `${g.capability}: ${g.reason}`).join(", ") });
    }
    return true;
  } catch (e) {
    const msg = e instanceof ApiClientError ? e.message : String(e);
    toast.error("Could not add address", { description: msg });
    return false;
  }
}

/** Adds one transaction (fetched by txid) to the graph, anchored near `anchor`. */
export async function addTransactionToGraph(txid: string, anchor?: string) {
  try {
    const r = await api.getTransaction(txid);
    const s = getInvestigation();
    const { addedAddresses } = s.addTransactions([r.transaction], anchor);
    s.select({ kind: "tx", id: txid }, "transaction");
    loadMissingDetails(addedAddresses);
  } catch (e) {
    toast.error("Could not load transaction", { description: (e as Error).message });
  }
}

/** Adds several known addresses (e.g. cluster members) to the graph. */
export function addAddressesToGraph(addresses: string[]) {
  const s = getInvestigation();
  for (const a of addresses) s.addAddressToGraph(a);
  loadMissingDetails(addresses);
}

// ---------------------------------------------------------------------------
// Exploration
// ---------------------------------------------------------------------------

/** Max NEW address nodes one exploration may add (high fan-out txs can have hundreds of outputs). */
export const MAX_NEW_ADDRESSES_PER_EXPLORATION = 30;

/**
 * Picks which new counterparties to place on the graph: the focus address's counterparties with
 * the largest values first. Everything else stays reachable via the transaction details panel.
 */
export function selectNewAddresses(
  txs: { inputs: { address: string | null; valueSats: string | null }[]; outputs: { address: string | null; valueSats: string }[] }[],
  onGraph: ReadonlySet<string>,
  excluded: ReadonlySet<string>,
  cap: number,
): { allowed: Set<string>; capped: string[] } {
  const value = new Map<string, bigint>();
  const bump = (a: string | null, v: string | null) => {
    if (!a || onGraph.has(a) || excluded.has(a)) return;
    value.set(a, (value.get(a) ?? 0n) + (v === null ? 0n : BigInt(v)));
  };
  for (const tx of txs) {
    for (const i of tx.inputs) bump(i.address, i.valueSats);
    for (const o of tx.outputs) bump(o.address, o.valueSats);
  }
  const ranked = [...value.entries()].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : a[0].localeCompare(b[0]))).map(([a]) => a);
  return { allowed: new Set(ranked.slice(0, cap)), capped: ranked.slice(cap) };
}

const DIRECTION_LABEL: Record<ExploreDirection, string> = { incoming: "incoming", outgoing: "outgoing", both: "incoming & outgoing" };

/**
 * Expands `address` in the given direction using `filters` (defaults to the sidebar filters).
 * New transactions and counterparties are merged into the graph; nothing is removed.
 */
export async function exploreAddress(address: string, direction: ExploreDirection, filters?: ExploreFilterForm): Promise<void> {
  const s = getInvestigation();
  const form = filters ?? s.exploreFilters;
  let body;
  try {
    body = buildExploreBody(address, direction, form, Math.floor(Date.now() / 1000));
  } catch (e) {
    if (e instanceof FilterFormError) toast.error("Invalid exploration filters", { description: e.message });
    else throw e;
    return;
  }
  if (s.exploring.includes(address)) return;
  s.setExploring(address, true);
  if (!s.graphAddresses.includes(address)) s.addAddressToGraph(address);
  try {
    const r = await api.explore(body);
    const excluded = r.excludedAddresses.map((e) => e.address);
    // With Min/Max BTC, only in-range counterparties (and the focus address) become nodes.
    if (r.amountFiltered) {
      const keep = new Set([address, ...r.counterparties.map((c) => c.address)]);
      for (const t of r.transactions)
        for (const a of [...t.inputs.map((i) => i.address), ...t.outputs.map((o) => o.address)]) if (a && !keep.has(a)) excluded.push(a);
    }
    const { capped } = selectNewAddresses(
      r.transactions,
      new Set(getInvestigation().graphAddresses),
      new Set(excluded),
      MAX_NEW_ADDRESSES_PER_EXPLORATION,
    );
    const { addedTxids, addedAddresses } = getInvestigation().addTransactions(r.transactions, address, { skipAddresses: [...excluded, ...capped] });
    const labelChecksIncomplete = r.stats.labelLookupsSkipped + r.stats.labelLookupsFailed;
    getInvestigation().recordExploration({
      address,
      direction,
      at: Math.floor(Date.now() / 1000),
      addedTxids,
      addedAddresses,
      matched: r.stats.matched,
      scanned: r.stats.scanned,
      pagesFetched: r.stats.pagesFetched,
      truncated: r.stats.truncated,
      stoppedAtDateFrom: r.stats.stoppedAtDateFrom,
      excluded: r.excludedAddresses,
      cappedAddresses: capped.length,
      labelChecksIncomplete,
      providers: r.providers,
      filtersSummary: summarizeFilters(form),
    });
    getInvestigation().setHighlighted([...addedTxids.map(txNodeId), ...addedAddresses.map(addrNodeId)]);
    loadMissingDetails(addedAddresses);

    const what = `${r.stats.matched} ${DIRECTION_LABEL[direction]} tx (${addedTxids.length} new), ${addedAddresses.length} new addresses`;
    const notes = [
      r.stats.truncated ? `limit reached after scanning ${r.stats.scanned} tx — more history exists` : null,
      r.excludedAddresses.length ? `${r.excludedAddresses.length} known-entity counterparties not added` : null,
      capped.length ? `${capped.length} lower-value counterparties not added (node cap ${MAX_NEW_ADDRESSES_PER_EXPLORATION})` : null,
      form.excludeKnownEntities && labelChecksIncomplete
        ? `${labelChecksIncomplete} counterparties could not be checked for entity labels (rate limit/budget) and were added`
        : null,
    ].filter(Boolean);
    if (r.stats.matched === 0) toast.info("No matching transactions", { description: `Scanned ${r.stats.scanned} tx. ${summarizeFilters(form)}` });
    else toast.success(`Explored: ${what}`, { description: notes.join(" · ") || undefined });
  } catch (e) {
    toast.error("Exploration failed", { description: (e as Error).message });
  } finally {
    getInvestigation().setExploring(address, false);
  }
}

// ---------------------------------------------------------------------------
// Paths within the loaded graph
// ---------------------------------------------------------------------------

/** Node and edge ids (both bipartite and projected views) that make up a path. */
export function pathHighlightIds(path: GraphPath): string[] {
  const ids: string[] = [];
  const steps = path.steps;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    ids.push(st.kind === "address" ? addrNodeId(st.id) : txNodeId(st.id));
    if (st.kind === "tx") {
      const prev = steps[i - 1].id;
      const next = steps[i + 1].id;
      ids.push(`${txNodeId(st.id)}|in|${prev}`, `${txNodeId(st.id)}|out|${next}`);
      ids.push(`proj|${prev}|${next}`, `proj|${next}|${prev}`);
    }
  }
  return ids;
}

/**
 * Finds the shortest path between two graph addresses over the LOADED transactions
 * (follows input → output direction; falls back to undirected connectivity).
 */
export function findPathInGraph(from: string, to: string): GraphPath | null {
  const s = getInvestigation();
  const txs = Object.values(s.transactions).map(fromWireTx);
  const directed = findShortestPath(txs, from, to, { maxHops: 12 });
  const path = directed ?? findShortestPath(txs, from, to, { maxHops: 12, directed: false });
  if (!path) {
    s.setHighlighted([]);
    toast.info("No path in the loaded graph", { description: "Explore more transactions, or use automatic tracing (coming in Phase 5)." });
    return null;
  }
  s.setHighlighted(pathHighlightIds(path));
  if (directed) {
    toast.success(`Path found: ${path.hops} transaction hop${path.hops === 1 ? "" : "s"}`, {
      description: "Structural chain of transactions in the UTXO direction — not proof that specific funds moved along it.",
    });
  } else {
    toast.warning(`Connected via ${path.hops} hops, but not in the input→output direction`, {
      description: "The addresses are linked through shared transactions only.",
    });
  }
  return path;
}

export function nodeIdToRef(nodeId: string): { kind: "address" | "tx"; id: string } {
  return nodeId.startsWith("tx:") ? { kind: "tx", id: nodeId.slice(3) } : { kind: "address", id: nodeId.slice(5) };
}

export { addrNodeId, txNodeId };
