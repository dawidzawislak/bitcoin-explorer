import { type ExploreDirection, resolveTimeRange, TIME_RANGE_LABELS } from "@/domain/explore";
import { btcToSats, formatBtc } from "@/domain/money";
import type { ExploreRequestBody } from "@/server/api/schemas";
import type { ExploreFilterForm } from "./store";

export class FilterFormError extends Error {}

const iso = (unix: number) => new Date(unix * 1000).toISOString();
const dayStart = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);
const dayEnd = (d: string) => Math.floor(Date.parse(`${d}T23:59:59Z`) / 1000);

function parseBtc(label: string, v: string): bigint | undefined {
  if (!v.trim()) return undefined;
  try {
    const sats = btcToSats(v.trim());
    if (sats < 0n) throw new Error();
    return sats;
  } catch {
    throw new FilterFormError(`${label}: enter a BTC amount with at most 8 decimals`);
  }
}

/** Converts the UI filter form into the API request body. Throws FilterFormError on invalid input. */
export function buildExploreBody(address: string, direction: ExploreDirection, f: ExploreFilterForm, nowSeconds: number): ExploreRequestBody {
  if (f.timeRange === "custom") {
    if (f.customFrom && Number.isNaN(dayStart(f.customFrom))) throw new FilterFormError("Invalid custom start date");
    if (f.customTo && Number.isNaN(dayEnd(f.customTo))) throw new FilterFormError("Invalid custom end date");
  }
  const range = resolveTimeRange(f.timeRange, nowSeconds, {
    from: f.customFrom ? dayStart(f.customFrom) : undefined,
    to: f.customTo ? dayEnd(f.customTo) : undefined,
  });
  if (range.dateFrom !== undefined && range.dateTo !== undefined && range.dateFrom > range.dateTo) {
    throw new FilterFormError("Start date must be before end date");
  }
  const min = parseBtc("Min amount", f.minAmountBtc);
  const max = parseBtc("Max amount", f.maxAmountBtc);
  if (min !== undefined && max !== undefined && min > max) throw new FilterFormError("Min amount exceeds max amount");
  let minConfirmations: number | undefined;
  if (f.minConfirmations.trim()) {
    minConfirmations = Number(f.minConfirmations);
    if (!Number.isInteger(minConfirmations) || minConfirmations < 0) throw new FilterFormError("Min confirmations must be a whole number ≥ 0");
  }
  return {
    address,
    direction,
    dateFrom: range.dateFrom !== undefined ? iso(range.dateFrom) : undefined,
    dateTo: range.dateTo !== undefined ? iso(range.dateTo) : undefined,
    minAmountSats: min?.toString(),
    maxAmountSats: max?.toString(),
    minConfirmations,
    maxTransactions: Math.min(200, Math.max(1, Math.floor(f.maxTransactions) || 25)),
    includeMempool: f.includeMempool,
    excludeKnownEntities: f.excludeKnownEntities,
  };
}

/** Human-readable one-line summary of active filters. */
export function summarizeFilters(f: ExploreFilterForm): string {
  const parts: string[] = [];
  if (f.timeRange === "custom") parts.push(`${f.customFrom || "…"} → ${f.customTo || "…"}`);
  else parts.push(TIME_RANGE_LABELS[f.timeRange]);
  const min = f.minAmountBtc.trim();
  const max = f.maxAmountBtc.trim();
  if (min || max) {
    const fmt = (v: string) => {
      try {
        return formatBtc(btcToSats(v)).replace(/\.?0+$/, "");
      } catch {
        return v;
      }
    };
    parts.push(`${min ? fmt(min) : "0"}–${max ? fmt(max) : "∞"} BTC`);
  }
  if (f.minConfirmations.trim()) parts.push(`≥${f.minConfirmations} conf`);
  if (!f.includeMempool) parts.push("no mempool");
  if (f.excludeKnownEntities) parts.push("excl. known entities");
  parts.push(`max ${f.maxTransactions} tx`);
  return parts.join(" · ");
}
