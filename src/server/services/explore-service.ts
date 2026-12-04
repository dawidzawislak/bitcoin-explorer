import { type ExploreDirection, type ExploreFilters, type FilterRejection, rejectReason, relateTransaction } from "@/domain/explore";
import { counterpartyAmount } from "@/domain/tracing";
import type { BitcoinTransaction, Provenance, ProviderId } from "@/domain/models";
import type { AttemptRecord, ProviderManager } from "@/server/providers/manager";

export interface ExploreRequest {
  address: string;
  direction: ExploreDirection;
  filters: ExploreFilters;
  /** Maximum number of MATCHING transactions to return. */
  maxTransactions: number;
  /** When true, counterparties carrying a known-entity label are reported in `excludedAddresses`. */
  excludeKnownEntities: boolean;
}

export interface ExploreLimits {
  /** Max provider pages fetched for one exploration (protects quotas). */
  maxPages: number;
  /** Page size requested from providers. */
  pageSize: number;
  /** Max counterparties checked for labels when excluding known entities. */
  maxLabelLookups: number;
}

export const DEFAULT_EXPLORE_LIMITS: ExploreLimits = { maxPages: 8, pageSize: 50, maxLabelLookups: 25 };

export interface ExploreResult {
  address: string;
  direction: ExploreDirection;
  transactions: BitcoinTransaction[];
  /** Counterparty → direction and txids that connect it to the focus address. */
  /**
   * Counterparties connected to the focus address. With amount bounds, only those whose OWN
   * amount (received for outgoing, contributed as input for incoming) is within range.
   */
  counterparties: { address: string; direction: "incoming" | "outgoing"; txids: string[] }[];
  /** True when Min/Max amount bounds were applied (per counterparty). */
  amountFiltered: boolean;
  /** Counterparties not to be added as nodes (known entities when excluded). */
  excludedAddresses: { address: string; reason: string }[];
  stats: {
    pagesFetched: number;
    scanned: number;
    matched: number;
    rejected: Partial<Record<FilterRejection, number>>;
    /** True when `maxTransactions` or the page budget stopped the scan before history ended. */
    truncated: boolean;
    /** True when the provider reported no further pages. */
    reachedEnd: boolean;
    /** True when the scan stopped early because pages were older than dateFrom. */
    stoppedAtDateFrom: boolean;
    /** Counterparties not checked because of the lookup budget. */
    labelLookupsSkipped: number;
    /** Times paging switched provider and restarted the history (duplicates are skipped by txid). */
    historyRestarts: number;
    /** Lookups that failed (e.g. rate limited) — those counterparties are NOT known to be unlabelled. */
    labelLookupsFailed: number;
  };
  providers: ProviderId[];
  provenance: Provenance[];
  attempts: AttemptRecord[];
}

type Manager = Pick<ProviderManager, "getAddressTransactions" | "getAddressLabels">;

/**
 * Pages through an address's history (newest first, as all supported providers return it),
 * keeps transactions that match direction + filters, and stops on: maxTransactions reached,
 * page budget exhausted, end of history, or a page entirely older than `dateFrom`.
 */
export async function exploreAddress(
  manager: Manager,
  req: ExploreRequest,
  options: {
    limits?: Partial<ExploreLimits>;
    signal?: AbortSignal;
    nowSeconds?: number;
    /** How long to wait for a provider's local rate-limit token before falling back. */
    rateLimitWaitMs?: number;
  } = {},
): Promise<ExploreResult> {
  const limits = { ...DEFAULT_EXPLORE_LIMITS, ...options.limits };
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const matched: BitcoinTransaction[] = [];
  // Amount bounds apply per counterparty edge (same semantics as tracing), not to tx totals.
  const { minAmountSats: minEdge, maxAmountSats: maxEdge, ...txFilters } = req.filters;
  const amountFiltered = minEdge !== undefined || maxEdge !== undefined;
  const inRange = (v: bigint | null) => v !== null && (minEdge === undefined || v >= minEdge) && (maxEdge === undefined || v <= maxEdge);
  /** txid → counterparties kept for that tx. */
  const keptCounterparties = new Map<string, string[]>();
  const seen = new Set<string>();
  const rejected: Partial<Record<FilterRejection, number>> = {};
  const provenance: Provenance[] = [];
  const attempts: AttemptRecord[] = [];
  let cursor: string | null = null;
  let pagesFetched = 0;
  let scanned = 0;
  let reachedEnd = false;
  let stoppedAtDateFrom = false;
  let historyRestarts = 0;

  while (pagesFetched < limits.maxPages && matched.length < req.maxTransactions) {
    const page = await manager.getAddressTransactions(
      req.address,
      { cursor, limit: limits.pageSize, includeMempool: req.filters.includeMempool },
      options.signal,
      { rateLimitWaitMs: options.rateLimitWaitMs },
    );
    if (page.data.restartedFrom) historyRestarts++;
    pagesFetched++;
    provenance.push(page.provenance);
    attempts.push(...page.attempts);
    for (const tx of page.data.transactions) {
      if (seen.has(tx.txid)) continue;
      seen.add(tx.txid);
      scanned++;
      const reason = rejectReason(tx, req.address, req.direction, txFilters, now);
      if (reason) {
        rejected[reason] = (rejected[reason] ?? 0) + 1;
        continue;
      }
      const rel = relateTransaction(tx, req.address);
      const kept =
        amountFiltered && rel.direction !== "unrelated"
          ? rel.counterparties.filter((cp) => inRange(counterpartyAmount(tx, cp, rel.direction as "incoming" | "outgoing")))
          : rel.counterparties;
      if (amountFiltered && kept.length === 0) {
        rejected.amount = (rejected.amount ?? 0) + 1;
        continue;
      }
      keptCounterparties.set(tx.txid, kept);
      matched.push(tx);
      if (matched.length >= req.maxTransactions) break;
    }
    cursor = page.data.nextCursor;
    if (!cursor) {
      reachedEnd = true;
      break;
    }
    // History is newest-first: once a whole page of confirmed txs is older than dateFrom, stop.
    const df = req.filters.dateFrom;
    const confirmedTimes = page.data.transactions.filter((t) => t.status === "confirmed" && t.timestamp !== null).map((t) => t.timestamp!);
    if (df !== undefined && confirmedTimes.length > 0 && Math.max(...confirmedTimes) < df) {
      stoppedAtDateFrom = true;
      break;
    }
  }

  // Counterparties per direction.
  const cp = new Map<string, { address: string; direction: "incoming" | "outgoing"; txids: string[] }>();
  for (const tx of matched) {
    const rel = relateTransaction(tx, req.address);
    if (rel.direction === "unrelated") continue;
    for (const a of keptCounterparties.get(tx.txid) ?? rel.counterparties) {
      const key = `${rel.direction}|${a}`;
      const entry = cp.get(key) ?? { address: a, direction: rel.direction, txids: [] };
      entry.txids.push(tx.txid);
      cp.set(key, entry);
    }
  }
  const counterparties = [...cp.values()];

  // Optional known-entity exclusion, bounded by a lookup budget (labels are cached 24h).
  const excludedAddresses: ExploreResult["excludedAddresses"] = [];
  let labelLookupsSkipped = 0;
  let labelLookupsFailed = 0;
  if (req.excludeKnownEntities) {
    const unique = [...new Set(counterparties.map((c) => c.address))];
    const toCheck = unique.slice(0, limits.maxLabelLookups);
    labelLookupsSkipped = unique.length - toCheck.length;
    const results = await Promise.allSettled(toCheck.map((a) => manager.getAddressLabels(a, options.signal)));
    results.forEach((r, i) => {
      if (r.status === "rejected") labelLookupsFailed++;
      if (r.status === "fulfilled" && r.value.labels.length > 0) {
        excludedAddresses.push({ address: toCheck[i], reason: `known entity: ${r.value.labels.map((l) => l.name).join(", ")}` });
      }
    });
  }

  const truncated = !reachedEnd && !stoppedAtDateFrom;
  return {
    address: req.address,
    direction: req.direction,
    transactions: matched,
    counterparties,
    amountFiltered,
    excludedAddresses,
    stats: { pagesFetched, scanned, matched: matched.length, rejected, truncated, reachedEnd, stoppedAtDateFrom, labelLookupsSkipped, labelLookupsFailed, historyRestarts },
    providers: [...new Set(provenance.map((p) => p.provider))],
    provenance,
    attempts,
  };
}
