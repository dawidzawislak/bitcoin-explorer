/**
 * Manual exploration semantics (pure, shared by server and tests).
 *
 * Relative to a focus address A, a transaction is:
 * - OUTGOING if A appears among its inputs (A spent coins; any outputs to A are change),
 * - INCOMING if A appears only among its outputs (A received coins).
 * A transaction is never both, so "both" is simply the union.
 *
 * The amount used by amount filters is the value relevant to A in that direction:
 * - incoming: total paid to A
 * - outgoing: total paid to addresses other than A (excludes change back to A).
 *   This is a structural sum, not a claim that A funded every output.
 */
import type { BitcoinTransaction } from "./models";
import type { Sats } from "./money";

export type ExploreDirection = "incoming" | "outgoing" | "both";

export interface ExploreFilters {
  /** Unix seconds, inclusive. */
  dateFrom?: number;
  /** Unix seconds, inclusive. */
  dateTo?: number;
  minAmountSats?: Sats;
  maxAmountSats?: Sats;
  /** Mempool txs have 0 confirmations, so minConfirmations > 0 excludes them. */
  minConfirmations?: number;
  includeMempool: boolean;
}

export interface TxRelation {
  direction: "incoming" | "outgoing" | "unrelated";
  /** Value relevant to the address (see module doc). */
  amountSats: Sats;
  /** Addresses on the other side of the transaction from the focus address. */
  counterparties: string[];
}

export function relateTransaction(tx: BitcoinTransaction, address: string): TxRelation {
  const isInput = tx.inputs.some((i) => i.address === address);
  const isOutput = tx.outputs.some((o) => o.address === address);
  if (isInput) {
    const others = tx.outputs.filter((o) => o.address !== address);
    return {
      direction: "outgoing",
      amountSats: others.reduce((s, o) => s + o.valueSats, 0n),
      counterparties: unique(others.map((o) => o.address)),
    };
  }
  if (isOutput) {
    return {
      direction: "incoming",
      amountSats: tx.outputs.filter((o) => o.address === address).reduce((s, o) => s + o.valueSats, 0n),
      counterparties: unique(tx.inputs.map((i) => i.address)),
    };
  }
  return { direction: "unrelated", amountSats: 0n, counterparties: [] };
}

function unique(list: (string | null)[]): string[] {
  return [...new Set(list.filter((a): a is string => a !== null))];
}

export type FilterRejection = "direction" | "mempool" | "confirmations" | "date" | "amount";

/**
 * Returns `null` if the tx passes, otherwise the first reason it was rejected.
 * Mempool txs have no block time; for date filters they are treated as "now".
 */
export function rejectReason(
  tx: BitcoinTransaction,
  address: string,
  direction: ExploreDirection,
  f: ExploreFilters,
  nowSeconds: number,
): FilterRejection | null {
  const rel = relateTransaction(tx, address);
  if (rel.direction === "unrelated") return "direction";
  if (direction !== "both" && rel.direction !== direction) return "direction";
  if (tx.status === "mempool" && !f.includeMempool) return "mempool";
  if (f.minConfirmations !== undefined && f.minConfirmations > 0) {
    if (tx.confirmations === null || tx.confirmations < f.minConfirmations) return "confirmations";
  }
  const ts = tx.timestamp ?? (tx.status === "mempool" ? nowSeconds : null);
  if (f.dateFrom !== undefined && (ts === null || ts < f.dateFrom)) return "date";
  if (f.dateTo !== undefined && (ts === null || ts > f.dateTo)) return "date";
  if (f.minAmountSats !== undefined && rel.amountSats < f.minAmountSats) return "amount";
  if (f.maxAmountSats !== undefined && rel.amountSats > f.maxAmountSats) return "amount";
  return null;
}

// ---------------------------------------------------------------------------
// Time range presets
// ---------------------------------------------------------------------------

export const TIME_RANGE_PRESETS = ["24h", "7d", "30d", "1y", "all", "custom"] as const;
export type TimeRangePreset = (typeof TIME_RANGE_PRESETS)[number];

const SECONDS: Record<Exclude<TimeRangePreset, "all" | "custom">, number> = {
  "24h": 86_400,
  "7d": 7 * 86_400,
  "30d": 30 * 86_400,
  "1y": 365 * 86_400,
};

export const TIME_RANGE_LABELS: Record<TimeRangePreset, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "1y": "Last year",
  all: "All history",
  custom: "Custom range",
};

/** Resolves a preset into an inclusive [dateFrom, dateTo] window (unix seconds). */
export function resolveTimeRange(
  preset: TimeRangePreset,
  nowSeconds: number,
  custom?: { from?: number; to?: number },
): { dateFrom?: number; dateTo?: number } {
  if (preset === "all") return {};
  if (preset === "custom") return { dateFrom: custom?.from, dateTo: custom?.to };
  return { dateFrom: nowSeconds - SECONDS[preset] };
}
