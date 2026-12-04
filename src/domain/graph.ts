/**
 * Bipartite address/transaction graph.
 *
 * The canonical representation links ADDRESS nodes to TRANSACTION nodes:
 *   address --(input: spends)--> tx --(output: pays)--> address
 *
 * This preserves the UTXO structure exactly. A simplified address→address
 * projection is derivable (`projectAddressEdges`), but its edges only state
 * "source was an input and target was an output of the same transaction";
 * they never claim that source funded target.
 */
import type { BitcoinTransaction, EdgeDirection, GraphEdge } from "./models";
import type { Sats } from "./money";

export type LinkRole = "input" | "output";

/** Edge in the bipartite graph. Aggregated per (address, txid, role). */
export interface AddressTxLink {
  address: string;
  txid: string;
  role: LinkRole;
  /** vin / vout indices involved. */
  indices: number[];
  /** Sum of values on those indices; `null` if any input value is unknown. */
  valueSats: Sats | null;
}

export function txLinks(tx: BitcoinTransaction): AddressTxLink[] {
  const map = new Map<string, AddressTxLink>();
  const add = (role: LinkRole, address: string | null, index: number, value: Sats | null) => {
    if (!address) return;
    const key = `${role}|${address}`;
    const existing = map.get(key);
    if (existing) {
      existing.indices.push(index);
      existing.valueSats = existing.valueSats === null || value === null ? null : existing.valueSats + value;
    } else {
      map.set(key, { address, txid: tx.txid, role, indices: [index], valueSats: value });
    }
  };
  for (const i of tx.inputs) add("input", i.address, i.index, i.valueSats);
  for (const o of tx.outputs) add("output", o.address, o.index, o.valueSats);
  return [...map.values()];
}

export function inputAddresses(tx: BitcoinTransaction): Set<string> {
  return new Set(tx.inputs.map((i) => i.address).filter((a): a is string => a !== null));
}

export function outputAddresses(tx: BitcoinTransaction): Set<string> {
  return new Set(tx.outputs.map((o) => o.address).filter((a): a is string => a !== null));
}

/** Net effect of a transaction on an address (outputs to it minus inputs from it). */
export function netValueForAddress(tx: BitcoinTransaction, address: string): Sats | null {
  let net = 0n;
  for (const i of tx.inputs) {
    if (i.address !== address) continue;
    if (i.valueSats === null) return null;
    net -= i.valueSats;
  }
  for (const o of tx.outputs) if (o.address === address) net += o.valueSats;
  return net;
}

export type TraversalDirection = "incoming" | "outgoing" | "both";

/**
 * Counterparty extraction (default strategy: structural adjacency).
 * - incoming: addresses that appear as INPUTS of txs where `address` is an OUTPUT
 * - outgoing: addresses that appear as OUTPUTS of txs where `address` is an INPUT
 * The address itself is excluded (self-change).
 */
export function counterparties(
  tx: BitcoinTransaction,
  address: string,
  direction: TraversalDirection,
): { incoming: string[]; outgoing: string[] } {
  const ins = inputAddresses(tx);
  const outs = outputAddresses(tx);
  const incoming = direction !== "outgoing" && outs.has(address) ? [...ins].filter((a) => a !== address) : [];
  const outgoing = direction !== "incoming" && ins.has(address) ? [...outs].filter((a) => a !== address) : [];
  return { incoming, outgoing };
}

// ---------------------------------------------------------------------------
// Merging / dedup
// ---------------------------------------------------------------------------

/**
 * Picks the better of two versions of the same transaction.
 * Preference: complete over truncated, confirmed over mempool, then the
 * more recently fetched version (fresher confirmation counts / reorg info).
 */
export function preferTransaction(a: BitcoinTransaction, b: BitcoinTransaction): BitcoinTransaction {
  if (a.txid !== b.txid) throw new Error("preferTransaction called with different txids");
  if (a.complete !== b.complete) return a.complete ? a : b;
  if (a.status !== b.status) return a.status === "confirmed" ? a : b;
  return b.provenance.fetchedAt >= a.provenance.fetchedAt ? b : a;
}

/** Returns a new record with `incoming` deduplicated into `existing`. Never removes entries. */
export function mergeTransactions(
  existing: Readonly<Record<string, BitcoinTransaction>>,
  incoming: Iterable<BitcoinTransaction>,
): { merged: Record<string, BitcoinTransaction>; added: string[] } {
  const merged = { ...existing };
  const added: string[] = [];
  for (const tx of incoming) {
    const prev = merged[tx.txid];
    if (!prev) {
      merged[tx.txid] = tx;
      added.push(tx.txid);
    } else {
      merged[tx.txid] = preferTransaction(prev, tx);
    }
  }
  return { merged, added };
}

// ---------------------------------------------------------------------------
// Address-level projection
// ---------------------------------------------------------------------------

/**
 * Projects transactions onto address→address edges (input address → output address).
 * Only addresses in `visible` (if given) are connected. Self-edges are skipped.
 *
 * `totalValueSats` = sum of output values paid to target in the edge's transactions.
 * This is a structural co-occurrence measure, not an attributed flow.
 */
export function projectAddressEdges(
  transactions: Iterable<BitcoinTransaction>,
  visible?: ReadonlySet<string>,
): GraphEdge[] {
  const edges = new Map<string, GraphEdge>();
  for (const tx of transactions) {
    const ins = [...inputAddresses(tx)].filter((a) => !visible || visible.has(a));
    if (ins.length === 0) continue;
    const outValue = new Map<string, Sats>();
    for (const o of tx.outputs) {
      if (!o.address || (visible && !visible.has(o.address))) continue;
      outValue.set(o.address, (outValue.get(o.address) ?? 0n) + o.valueSats);
    }
    for (const src of ins) {
      for (const [dst, value] of outValue) {
        if (src === dst) continue;
        const key = `${src}->${dst}`;
        const e = edges.get(key);
        if (e) {
          if (!e.transactionIds.includes(tx.txid)) {
            e.transactionIds.push(tx.txid);
            e.totalValueSats += value;
            e.firstSeenAt = minTs(e.firstSeenAt, tx.timestamp);
            e.lastSeenAt = maxTs(e.lastSeenAt, tx.timestamp);
          }
        } else {
          edges.set(key, {
            sourceAddressId: src,
            targetAddressId: dst,
            transactionIds: [tx.txid],
            totalValueSats: value,
            firstSeenAt: tx.timestamp,
            lastSeenAt: tx.timestamp,
            direction: "forward",
          });
        }
      }
    }
  }
  // Mark pairs that exist in both directions.
  for (const e of edges.values()) {
    if (edges.has(`${e.targetAddressId}->${e.sourceAddressId}`)) e.direction = "bidirectional" satisfies EdgeDirection;
  }
  return [...edges.values()];
}

// ---------------------------------------------------------------------------
// Path finding over the loaded bipartite graph
// ---------------------------------------------------------------------------

export interface GraphPath {
  /** Alternating addresses and txids: [addr, txid, addr, txid, addr, …]. */
  steps: { kind: "address" | "tx"; id: string }[];
  /** Number of transaction hops. */
  hops: number;
}

/**
 * Shortest structural path from `from` to `to` following the UTXO direction
 * (input address → tx → output address), via BFS over the given transactions.
 * With `directed: false` edges are followed both ways (connectivity, not flow).
 * A path is a co-occurrence chain; it does not prove funds moved along it.
 */
export function findShortestPath(
  transactions: Iterable<BitcoinTransaction>,
  from: string,
  to: string,
  options: { maxHops?: number; directed?: boolean } = {},
): GraphPath | null {
  const maxHops = options.maxHops ?? 10;
  const directed = options.directed ?? true;
  // address → [{txid, next addresses}]
  const adj = new Map<string, { txid: string; next: string[] }[]>();
  const link = (a: string, txid: string, next: string[]) => {
    const list = adj.get(a) ?? [];
    list.push({ txid, next });
    adj.set(a, list);
  };
  for (const tx of transactions) {
    const ins = [...inputAddresses(tx)];
    const outs = [...outputAddresses(tx)];
    for (const a of ins) link(a, tx.txid, outs.filter((o) => o !== a));
    if (!directed) for (const a of outs) link(a, tx.txid, ins.filter((i) => i !== a));
  }
  if (from === to) return { steps: [{ kind: "address", id: from }], hops: 0 };
  const prev = new Map<string, { addr: string; txid: string }>();
  const depth = new Map<string, number>([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    const d = depth.get(cur)!;
    if (d >= maxHops) continue;
    for (const { txid, next } of adj.get(cur) ?? []) {
      for (const n of next) {
        if (depth.has(n)) continue;
        depth.set(n, d + 1);
        prev.set(n, { addr: cur, txid });
        if (n === to) {
          const steps: GraphPath["steps"] = [{ kind: "address", id: to }];
          let at = to;
          while (at !== from) {
            const p = prev.get(at)!;
            steps.unshift({ kind: "address", id: p.addr }, { kind: "tx", id: p.txid });
            at = p.addr;
          }
          return { steps, hops: d + 1 };
        }
        queue.push(n);
      }
    }
  }
  return null;
}

function minTs(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}
function maxTs(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}
