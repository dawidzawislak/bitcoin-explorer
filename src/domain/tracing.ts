/**
 * Tracing primitives shared by the engine, the UI and tests.
 *
 * Paths are stored in FUND-FLOW order (upstream → downstream), regardless of the traversal
 * direction used to find them: an outgoing trace yields source → … → found address; an
 * incoming trace yields found address → … → source. A path is a chain of transactions in
 * which each address was an input of the next hop's transaction — a structural link, not
 * proof that particular coins moved along it.
 */
import type { BitcoinTransaction, EntityCategory } from "./models";
import { relateTransaction } from "./explore";
import type { Sats } from "./money";

export type TraceDirection = "incoming" | "outgoing" | "both";

// ---------------------------------------------------------------------------
// Counterparty extraction strategies
// ---------------------------------------------------------------------------

export const COUNTERPARTY_STRATEGIES = ["all", "largest"] as const;
export type CounterpartyStrategyName = (typeof COUNTERPARTY_STRATEGIES)[number];

export const COUNTERPARTY_STRATEGY_LABELS: Record<CounterpartyStrategyName, string> = {
  all: "All counterparties (complete, can fan out quickly)",
  largest: "Largest counterparty only (follow-the-money heuristic)",
};

/**
 * Selects which addresses to continue from, given that `address` relates to `tx` in a
 * given direction. Returns [] if the tx is not in that direction for the address.
 */
export interface CounterpartyStrategy {
  name: CounterpartyStrategyName;
  next(tx: BitcoinTransaction, address: string, direction: "incoming" | "outgoing"): string[];
}

const allCounterparties: CounterpartyStrategy = {
  name: "all",
  next(tx, address, direction) {
    const rel = relateTransaction(tx, address);
    return rel.direction === direction ? rel.counterparties : [];
  },
};

/**
 * Heuristic: follow only the single largest non-self output (outgoing) or the single largest
 * input address (incoming). Ties break by address for determinism.
 */
const largestCounterparty: CounterpartyStrategy = {
  name: "largest",
  next(tx, address, direction) {
    const rel = relateTransaction(tx, address);
    if (rel.direction !== direction) return [];
    const totals = new Map<string, Sats>();
    if (direction === "outgoing") {
      for (const o of tx.outputs) if (o.address && o.address !== address) totals.set(o.address, (totals.get(o.address) ?? 0n) + o.valueSats);
    } else {
      for (const i of tx.inputs) if (i.address && i.address !== address) totals.set(i.address, (totals.get(i.address) ?? 0n) + (i.valueSats ?? 0n));
    }
    let best: [string, Sats] | null = null;
    for (const e of totals) if (!best || e[1] > best[1] || (e[1] === best[1] && e[0] < best[0])) best = e;
    return best ? [best[0]] : [];
  },
};

/**
 * Value attributable to one counterparty edge of `tx`, as seen from `address`:
 * - outgoing: total paid to `counterparty` in the outputs,
 * - incoming: total `counterparty` contributed as inputs (null if any of its input values is unknown).
 */
export function counterpartyAmount(tx: BitcoinTransaction, counterparty: string, direction: "incoming" | "outgoing"): Sats | null {
  if (direction === "outgoing") return tx.outputs.filter((o) => o.address === counterparty).reduce((s, o) => s + o.valueSats, 0n);
  let total = 0n;
  for (const i of tx.inputs) {
    if (i.address !== counterparty) continue;
    if (i.valueSats === null) return null;
    total += i.valueSats;
  }
  return total;
}

export function counterpartyStrategy(name: CounterpartyStrategyName): CounterpartyStrategy {
  return name === "largest" ? largestCounterparty : allCounterparties;
}

// ---------------------------------------------------------------------------
// Result shapes
// ---------------------------------------------------------------------------

export type TraceNodeRole = "source" | "target" | "terminal" | "intermediate";

export interface TracePathStep {
  address: string;
  /** Transaction leading FROM this address to the next step (absent on the last step). */
  txid?: string;
}

export interface TracePath {
  /** Address where the search started. */
  source: string;
  /** Address that ends the path (a target or a terminal entity). */
  end: string;
  kind: "target" | "terminal";
  /** Fund-flow order. */
  steps: TracePathStep[];
  hops: number;
  /** Set for terminal paths: why the trace stopped here. */
  terminal?: { category: EntityCategory; label: string };
  /** Heuristic estimate — see allocation.ts. Absent if inputs were incomplete. */
  estimate?: FlowEstimate;
}

// ---------------------------------------------------------------------------
// Proportional (haircut) value estimate along a path — ANALYTICAL HEURISTIC
// ---------------------------------------------------------------------------

export const ALLOCATION_METHOD = "proportional (haircut)";

export interface FlowEstimate {
  method: typeof ALLOCATION_METHOD;
  /** Estimated satoshis arriving at each subsequent step (length = hops). */
  perHopSats: Sats[];
  finalSats: Sats;
  /** Human-readable caveat to show next to the number. */
  caveat: string;
}

/**
 * Estimates how much value could have moved along a fund-flow path using proportional
 * allocation: in each transaction, every output is assumed to be funded by all inputs in
 * proportion to their value. The amount carried into hop k+1 is limited by what the
 * intermediate address actually contributed to that transaction:
 *
 *   carried₁   = out(next) × in(source) / Σin
 *   carried₍k+1₎ = out(next) × min(carriedₖ, in(addr)) / Σin
 *
 * This is NOT a blockchain fact. Bitcoin does not link specific inputs to specific outputs.
 * Returns null when any involved input value is unknown.
 */
export function estimateProportionalFlow(path: TracePath, txById: ReadonlyMap<string, BitcoinTransaction>): FlowEstimate | null {
  const perHop: Sats[] = [];
  let carried: Sats | null = null;
  for (let i = 0; i < path.steps.length - 1; i++) {
    const { address, txid } = path.steps[i];
    const next = path.steps[i + 1].address;
    const tx = txid ? txById.get(txid) : undefined;
    if (!tx) return null;
    if (tx.inputs.some((inp) => inp.valueSats === null && !inp.isCoinbase)) return null;
    const totalIn = tx.inputs.reduce((s, inp) => s + (inp.valueSats ?? 0n), 0n);
    const fromAddr = tx.inputs.filter((inp) => inp.address === address).reduce((s, inp) => s + (inp.valueSats ?? 0n), 0n);
    const toNext = tx.outputs.filter((o) => o.address === next).reduce((s, o) => s + o.valueSats, 0n);
    if (totalIn === 0n || fromAddr === 0n || toNext === 0n) return null;
    const contributed: Sats = carried === null ? fromAddr : carried < fromAddr ? carried : fromAddr;
    carried = (toNext * contributed) / totalIn;
    perHop.push(carried);
  }
  if (carried === null) return null;
  return {
    method: ALLOCATION_METHOD,
    perHopSats: perHop,
    finalSats: carried,
    caveat: "Estimate assuming every output is funded by all inputs in proportion to their value. Not a blockchain fact.",
  };
}
