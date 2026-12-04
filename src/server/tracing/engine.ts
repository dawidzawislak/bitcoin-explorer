/**
 * BFS tracing engine.
 *
 * Level-by-level breadth-first traversal over the address/transaction graph, starting from
 * one or more source addresses. Every provider call goes through injected dependencies (the
 * ProviderManager in production), so the engine is deterministic and testable offline.
 *
 * Semantics:
 * - For each processed address the engine fetches its matching transactions in the trace
 *   direction (reusing exploration filters/paging) and asks the counterparty strategy which
 *   addresses to continue from.
 * - Addresses are visited once (first discovery = shortest depth). All parents at that depth are
 *   kept, so path reconstruction finds a shortest path.
 * - Addresses labelled with a stop category (default: exchange, mixer) are TERMINAL: recorded,
 *   reported with a path, but never expanded. Same for targets when `stopAtTargets`.
 * - Limits (depth, addresses, transactions, time) and cancellation end the trace gracefully
 *   with a partial result and a `stopReason`; they never throw.
 */
import type { ExploreFilters } from "@/domain/explore";
import { primaryLabel } from "@/domain/entities";
import type { AddressLabel, BitcoinTransaction, EntityCategory, ProviderId } from "@/domain/models";
import {
  counterpartyAmount,
  type CounterpartyStrategyName,
  counterpartyStrategy,
  estimateProportionalFlow,
  type TraceDirection,
  type TraceNodeRole,
  type TracePath,
  type TracePathStep,
} from "@/domain/tracing";
import type { ProviderManager } from "@/server/providers/manager";
import { exploreAddress } from "@/server/services/explore-service";

export interface TraceParams {
  startAddresses: string[];
  targetAddresses: string[];
  maxDepth: number;
  direction: TraceDirection;
  filters: ExploreFilters;
  maxAddresses: number;
  maxTransactions: number;
  maxTransactionsPerAddress: number;
  maxExecutionTimeMs: number;
  stopAtTargets: boolean;
  /** Entity categories that end a branch (the address is reported but not expanded). */
  stopAtCategories: EntityCategory[];
  strategy: CounterpartyStrategyName;
}

export interface TraceDeps {
  getAddressTransactions: ProviderManager["getAddressTransactions"];
  /** Merged labels (provider + investigator). Should throw if the lookup failed. */
  getLabels(address: string, signal?: AbortSignal): Promise<AddressLabel[]>;
  /** Optional: warm the label cache for a whole BFS level in one batch before classifying it. */
  prefetchLabels?(addresses: string[], signal?: AbortSignal): Promise<unknown>;
  /** Max concurrent address fetches within a BFS level. */
  concurrency?: number;
  now?: () => number;
}

export interface TraceProgress {
  depth: number;
  processedAddresses: number;
  discoveredAddresses: number;
  processedTransactions: number;
  queueSize: number;
  currentAddress: string | null;
  elapsedMs: number;
}

export type TraceStopReason = "completed" | "max_depth" | "max_addresses" | "max_transactions" | "timeout" | "cancelled" | "targets_found";

export interface TracedAddress {
  address: string;
  depth: number;
  role: TraceNodeRole;
  expanded: boolean;
  /** Why the address was not expanded (terminal entity, target, depth limit, error…). */
  notExpandedReason?: string;
  labels: { name: string; category: EntityCategory; source: string; verified: boolean }[];
  labelLookup: "ok" | "failed" | "skipped";
}

export interface TraceResult {
  stopReason: TraceStopReason;
  addresses: TracedAddress[];
  transactions: BitcoinTransaction[];
  paths: TracePath[];
  targetsFound: string[];
  targetsNotFound: string[];
  terminals: { address: string; category: EntityCategory; label: string; depth: number }[];
  errors: { address: string; message: string }[];
  stats: {
    depthReached: number;
    addressesDiscovered: number;
    addressesExpanded: number;
    transactionsMatched: number;
    transactionsScanned: number;
    pagesFetched: number;
    labelLookups: number;
    labelLookupsFailed: number;
    /** Counterparty edges not followed because their amount was outside [min, max]. */
    edgesOutOfRange: number;
    /** Address histories restarted on another provider after the paging provider failed. */
    historyRestarts: number;
    durationMs: number;
  };
  providers: ProviderId[];
}

interface Parent {
  from: string;
  txid: string;
  /** Traversal direction of this edge relative to `from`. */
  dir: "incoming" | "outgoing";
}

class StopTrace extends Error {
  constructor(readonly reason: TraceStopReason) {
    super(reason);
  }
}

async function pool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export async function runTrace(
  params: TraceParams,
  deps: TraceDeps,
  options: { signal?: AbortSignal; onProgress?: (p: TraceProgress) => void } = {},
): Promise<TraceResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const deadline = started + params.maxExecutionTimeMs;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new DOMException("trace time limit", "TimeoutError")), params.maxExecutionTimeMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout.signal]) : timeout.signal;
  const strategy = counterpartyStrategy(params.strategy);
  const { minAmountSats: minEdge, maxAmountSats: maxEdge, ...txFilters } = params.filters;
  const amountFiltered = minEdge !== undefined || maxEdge !== undefined;
  /** Whether the edge value to/from a counterparty satisfies the amount bounds (unknown → no). */
  const edgeInRange = (v: bigint | null) =>
    !amountFiltered || (v !== null && (minEdge === undefined || v >= minEdge) && (maxEdge === undefined || v <= maxEdge));
  const targets = new Set(params.targetAddresses);
  const stopCats = new Set(params.stopAtCategories);
  const sources = new Set(params.startAddresses);

  const nodes = new Map<string, TracedAddress>();
  const parents = new Map<string, Parent[]>();
  const txs = new Map<string, BitcoinTransaction>();
  const errors: TraceResult["errors"] = [];
  const terminals: TraceResult["terminals"] = [];
  const providers = new Set<ProviderId>();
  let processed = 0;
  let scanned = 0;
  let pages = 0;
  let labelLookups = 0;
  let labelLookupsFailed = 0;
  let edgesOutOfRange = 0;
  let historyRestarts = 0;
  let depthReached = 0;
  let stopReason: TraceStopReason = "completed";
  let truncatedByAddresses = false;
  let frontier: string[] = [];

  for (const a of params.startAddresses) {
    if (nodes.has(a)) continue;
    nodes.set(a, { address: a, depth: 0, role: "source", expanded: false, labels: [], labelLookup: "skipped" });
    frontier.push(a);
  }

  const checkStop = () => {
    if (options.signal?.aborted) throw new StopTrace("cancelled");
    if (timeout.signal.aborted || now() >= deadline) throw new StopTrace("timeout");
  };
  const progress = (depth: number, current: string | null, queue: number) =>
    options.onProgress?.({
      depth,
      processedAddresses: processed,
      discoveredAddresses: nodes.size,
      processedTransactions: txs.size,
      queueSize: queue,
      currentAddress: current,
      elapsedMs: now() - started,
    });

  /** Label check for stop categories. Never stops sources. */
  async function classify(node: TracedAddress): Promise<{ terminal: AddressLabel | null }> {
    if (node.role === "source" || stopCats.size === 0) return { terminal: null };
    labelLookups++;
    try {
      const labels = await deps.getLabels(node.address, signal);
      node.labelLookup = "ok";
      node.labels = labels.map((l) => ({ name: l.name, category: l.category, source: l.source, verified: l.verifiedAt !== null }));
      const stopLabel = labels.find((l) => stopCats.has(l.category)) ?? null;
      return { terminal: stopLabel ? (primaryLabel(labels.filter((l) => stopCats.has(l.category))) ?? stopLabel) : null };
    } catch {
      if (signal.aborted) throw new StopTrace(options.signal?.aborted ? "cancelled" : "timeout");
      labelLookupsFailed++;
      node.labelLookup = "failed";
      return { terminal: null };
    }
  }

  type Fetched = { address: string; result?: Awaited<ReturnType<typeof exploreAddress>>; error?: string; terminal?: AddressLabel | null; skip?: string };

  try {
    for (let depth = 0; frontier.length > 0; depth++) {
      checkStop();
      depthReached = depth;
      const remainingTx = () => params.maxTransactions - txs.size;

      // 0) one batch label lookup for the level (instead of one rate-limited request per address).
      if (stopCats.size > 0 && deps.prefetchLabels) {
        const toClassify = frontier.filter((a) => nodes.get(a)?.role !== "source");
        if (toClassify.length) await deps.prefetchLabels(toClassify, signal).catch(() => undefined);
        checkStop();
      }

      // 1) classify + fetch the whole level concurrently (results merged in frontier order).
      const fetched = await pool<string, Fetched>(frontier, deps.concurrency ?? 3, async (address) => {
        checkStop();
        progress(depth, address, frontier.length);
        const node = nodes.get(address)!;
        const { terminal } = await classify(node);
        if (terminal) return { address, terminal };
        if (targets.has(address) && params.stopAtTargets && node.role !== "source") return { address, skip: "target reached (stop at targets)" };
        if (depth >= params.maxDepth) return { address, skip: "maximum depth" };
        const budget = Math.min(params.maxTransactionsPerAddress, Math.max(0, remainingTx()));
        if (budget === 0) return { address, skip: "transaction limit reached" };
        try {
          const result = await exploreAddress(
            { getAddressTransactions: deps.getAddressTransactions, getAddressLabels: async () => ({ labels: [], attempts: [] }) },
            // Amount bounds are applied per counterparty edge below, not to the transaction total.
            { address, direction: params.direction, filters: txFilters, maxTransactions: budget, excludeKnownEntities: false },
            { signal },
          );
          return { address, result };
        } catch (e) {
          if (signal.aborted) throw new StopTrace(options.signal?.aborted ? "cancelled" : "timeout");
          return { address, error: (e as Error).message };
        }
      });

      // 2) merge in deterministic order, discover the next level.
      const next: string[] = [];
      for (const f of fetched) {
        const node = nodes.get(f.address)!;
        processed++;
        if (f.terminal) {
          node.role = "terminal";
          node.notExpandedReason = `${f.terminal.category}: ${f.terminal.name}`;
          terminals.push({ address: f.address, category: f.terminal.category, label: f.terminal.name, depth: node.depth });
          continue;
        }
        if (f.skip) {
          node.notExpandedReason = f.skip;
          continue;
        }
        if (f.error) {
          node.notExpandedReason = "provider error";
          errors.push({ address: f.address, message: f.error });
          continue;
        }
        const r = f.result!;
        node.expanded = true;
        scanned += r.stats.scanned;
        historyRestarts += r.stats.historyRestarts;
        pages += r.stats.pagesFetched;
        r.providers.forEach((p) => providers.add(p));
        for (const tx of r.transactions) {
          const dirs: ("incoming" | "outgoing")[] = params.direction === "both" ? ["incoming", "outgoing"] : [params.direction];
          const edges = dirs.flatMap((dir) =>
            strategy
              .next(tx, f.address, dir)
              .filter((cp) => {
                const ok = edgeInRange(counterpartyAmount(tx, cp, dir));
                if (!ok) edgesOutOfRange++;
                return ok;
              })
              .map((cp) => ({ cp, dir })),
          );
          // With an amount filter, a transaction without any in-range edge is not part of the trace.
          if (amountFiltered && edges.length === 0) continue;
          if (!txs.has(tx.txid)) {
            if (txs.size >= params.maxTransactions) {
              stopReason = "max_transactions";
              break;
            }
            txs.set(tx.txid, tx);
          }
          for (const { cp, dir } of edges) {
            if (sources.has(cp) && nodes.get(cp)?.role === "source") continue;
            const existing = nodes.get(cp);
            if (existing) {
              // Same-depth alternative parent → keep for path reconstruction.
              if (existing.depth === depth + 1) parents.get(cp)?.push({ from: f.address, txid: tx.txid, dir });
              continue;
            }
            if (nodes.size >= params.maxAddresses) {
              truncatedByAddresses = true;
              continue;
            }
            nodes.set(cp, { address: cp, depth: depth + 1, role: targets.has(cp) ? "target" : "intermediate", expanded: false, labels: [], labelLookup: "skipped" });
            parents.set(cp, [{ from: f.address, txid: tx.txid, dir }]);
            next.push(cp);
          }
        }
      }
      progress(depth, null, next.length);

      if (params.stopAtTargets && targets.size > 0 && [...targets].every((t) => nodes.has(t))) {
        // Targets are discovered but not yet processed; mark them and stop.
        for (const t of next) if (targets.has(t)) nodes.get(t)!.notExpandedReason = "target reached (stop at targets)";
        stopReason = "targets_found";
        frontier = [];
        break;
      }
      if (stopReason === "max_transactions") break;
      // Addresses at maxDepth are still processed next level (label/terminal check) but not expanded.
      frontier = next;
    }
  } catch (e) {
    if (!(e instanceof StopTrace)) throw e;
    stopReason = e.reason;
  } finally {
    clearTimeout(timer);
  }
  if (stopReason === "completed") {
    if (truncatedByAddresses) stopReason = "max_addresses";
    else if ([...nodes.values()].some((n) => n.notExpandedReason === "maximum depth")) stopReason = "max_depth";
  }

  // Path reconstruction (shortest, first parent), fund-flow order.
  const pathTo = (end: string): { steps: TracePathStep[]; source: string; consistent: boolean } | null => {
    const chain: Parent[] = [];
    let at = end;
    const guard = new Set<string>();
    while (!sources.has(at) || nodes.get(at)?.role !== "source") {
      const p = parents.get(at)?.[0];
      if (!p || guard.has(at)) return null;
      guard.add(at);
      chain.unshift(p);
      at = p.from;
    }
    const source = at;
    const consistent = chain.every((c) => c.dir === chain[0]?.dir);
    // Discovery order: source -c0-> a1 -c1-> … -> end  (chain[i].from is the i-th step's address)
    const discovery: TracePathStep[] = [...chain.map((c) => ({ address: c.from, txid: c.txid })), { address: end }];
    if (!consistent || chain.length === 0 || chain[0].dir === "outgoing") return { steps: discovery, source, consistent };
    // Incoming traversal: funds flowed end → … → source. Reverse, re-attaching txids to the upstream step.
    const rev: TracePathStep[] = [];
    for (let i = discovery.length - 1; i >= 0; i--) {
      rev.push({ address: discovery[i].address, txid: i > 0 ? discovery[i - 1].txid : undefined });
    }
    return { steps: rev, source, consistent };
  };

  const txById = new Map(txs);
  const paths: TracePath[] = [];
  const addPath = (end: string, kind: TracePath["kind"], terminal?: TracePath["terminal"]) => {
    const p = pathTo(end);
    if (!p) return;
    const path: TracePath = { source: p.source, end, kind, steps: p.steps, hops: p.steps.length - 1, terminal };
    if (p.consistent) {
      const est = estimateProportionalFlow(path, txById);
      if (est) path.estimate = est;
    }
    paths.push(path);
  };
  const targetsFound = params.targetAddresses.filter((t) => nodes.has(t) && !sources.has(t));
  for (const t of targetsFound) addPath(t, "target");
  for (const t of terminals) addPath(t.address, "terminal", { category: t.category, label: t.label });

  return {
    stopReason,
    addresses: [...nodes.values()],
    transactions: [...txs.values()],
    paths,
    targetsFound,
    targetsNotFound: params.targetAddresses.filter((t) => !targetsFound.includes(t) && !sources.has(t)),
    terminals,
    errors,
    stats: {
      depthReached,
      addressesDiscovered: nodes.size,
      addressesExpanded: [...nodes.values()].filter((n) => n.expanded).length,
      transactionsMatched: txs.size,
      transactionsScanned: scanned,
      pagesFetched: pages,
      labelLookups,
      labelLookupsFailed,
      edgesOutOfRange,
      historyRestarts,
      durationMs: now() - started,
    },
    providers: [...providers],
  };
}
