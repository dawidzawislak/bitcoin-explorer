import type { BitcoinTransaction } from "@/domain/models";

/** Cache TTLs in seconds. */
export interface CacheTtlPolicy {
  addressInfo: number;
  addressTransactions: number;
  confirmedTransaction: number;
  /** Shallowly confirmed transactions (reorg risk) */
  shallowTransaction: number;
  mempoolTransaction: number;
  cluster: number;
  labels: number;
  /** Confirmations below this are considered reorg-exposed. */
  reorgSafetyDepth: number;
}

export const DEFAULT_CACHE_TTL: CacheTtlPolicy = {
  addressInfo: 10 * 60,
  addressTransactions: 2 * 60,
  confirmedTransaction: 7 * 24 * 3600,
  shallowTransaction: 5 * 60,
  mempoolTransaction: 30,
  cluster: 24 * 3600,
  labels: 24 * 3600,
  reorgSafetyDepth: 6,
};

/**
 * Reorg handling: only transactions buried by `reorgSafetyDepth` blocks are cached long-term.
 * Shallow and mempool transactions are re-fetched soon so reorgs/replacements surface.
 */
export function transactionTtl(tx: BitcoinTransaction, policy: CacheTtlPolicy): number {
  if (tx.status === "mempool") return policy.mempoolTransaction;
  if (tx.confirmations === null || tx.confirmations < policy.reorgSafetyDepth) return policy.shallowTransaction;
  return policy.confirmedTransaction;
}
