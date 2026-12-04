/**
 * Core domain model.
 *
 * Conventions:
 * - Monetary amounts: integer satoshis (`bigint`). Never floats.
 * - Timestamps: unix seconds (`number`), `null` when unknown (e.g. mempool).
 * - Every fact obtained from an external source carries `Provenance`.
 * - Provider-reported clusters and locally inferred clusters are distinguished
 *   via `ClusterOrigin`; neither is ever an identity verification.
 */
import type { BitcoinNetwork } from "./address";
import type { Sats } from "./money";

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

export type ProviderId =
  | "tokenview"
  | "walletexplorer"
  | "esplora"
  /** A specific Esplora-compatible server, e.g. `esplora@mempool.space` (several can be configured). */
  | `esplora@${string}`
  | "blockchair"
  | "mock"
  | "local";

/**
 * - `reported`: returned by a provider as data (confirmed chain fact or provider assertion).
 * - `inferred`: computed locally by a heuristic (e.g. common-input-ownership clustering).
 * - `user`: entered manually by an investigator.
 */
export type ProvenanceKind = "reported" | "inferred" | "user";

export interface Provenance {
  provider: ProviderId;
  kind: ProvenanceKind;
  /** Unix seconds when the data was fetched from the provider (not when served from cache). */
  fetchedAt: number;
  /** Whether this response was served from cache. */
  cached: boolean;
  /** Provider endpoint/resource used (never contains API keys). */
  resource?: string;
  /** Providers that were attempted and failed before this one answered. */
  fallbackFrom?: ProviderId[];
  /** Name of the heuristic, required when kind === "inferred". */
  heuristic?: string;
  /**
   * For indexers that lag the chain tip (e.g. WalletExplorer): the last block the provider had
   * indexed. Data newer than this block is missing from the response.
   */
  indexedToBlock?: number;
}

/** A value paired with where it came from. */
export interface Sourced<T> {
  data: T;
  provenance: Provenance;
}

// ---------------------------------------------------------------------------
// Entities & labels
// ---------------------------------------------------------------------------

export const ENTITY_CATEGORIES = [
  "exchange",
  "service",
  "mining_pool",
  "known_wallet",
  "mixer",
  "gambling",
  "marketplace",
  "other",
] as const;
export type EntityCategory = (typeof ENTITY_CATEGORIES)[number];

export interface Entity {
  id: string;
  name: string;
  category: EntityCategory;
}

export interface AddressLabel {
  name: string;
  category: EntityCategory;
  /** Provider or "user" that asserted this label. */
  source: ProviderId | "user";
  /** 0..1 — how much the source/heuristic is trusted. Not a verification. */
  confidence: number;
  /** Unix seconds when an investigator verified this label; `null` = unverified. */
  verifiedAt: number | null;
  /** Who verified it (investigator id). */
  verifiedBy?: string | null;
  /** Investigator note (evidence for a verification or a user label). */
  note?: string | null;
  /** Entity this label refers to (see domain/entities). */
  entityId?: string | null;
  provenance: Provenance;
}

// ---------------------------------------------------------------------------
// Clusters
// ---------------------------------------------------------------------------

export type ClusterOrigin = "provider-reported" | "locally-inferred";

export interface AddressCluster {
  /** Stable local id: `${provider}:${externalClusterId}` */
  id: string;
  provider: ProviderId;
  externalClusterId: string;
  /** Provider label for the cluster (e.g. "Bitstamp.net"). Not a verified identity. */
  label: string | null;
  /** 0..1 heuristic confidence of the clustering itself. */
  confidence: number;
  origin: ClusterOrigin;
  /** Heuristic used (e.g. "common-input-ownership"). */
  heuristic: string | null;
  addressCount: number | null;
  provenance: Provenance;
}

/** Assignment of an address to a cluster, from a specific source. */
export interface ClusterAssignment {
  address: string;
  cluster: AddressCluster;
  provenance: Provenance;
}

export interface ClusterAddressEntry {
  address: string;
  balanceSats: Sats | null;
  incomingTxCount: number | null;
  lastUsedInBlock: number | null;
}

export interface ClusterAddressesPage {
  cluster: AddressCluster;
  addresses: ClusterAddressEntry[];
  total: number | null;
  nextOffset: number | null;
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

export interface AddressNode {
  /** `${network}:${address}` */
  id: string;
  address: string;
  network: BitcoinNetwork;
  /** Primary cluster id (first assignment by provider priority); see `clusterAssignments` for all. */
  clusterId: string | null;
  entityId: string | null;
  labels: AddressLabel[];
  balanceSats: Sats | null;
  totalReceivedSats: Sats | null;
  totalSentSats: Sats | null;
  txCount: number | null;
  /** Unconfirmed (mempool) balance delta, if provider reports it. */
  mempoolBalanceDeltaSats: Sats | null;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
}

/** Address statistics as returned by a chain provider. */
export interface AddressInfo {
  address: string;
  network: BitcoinNetwork;
  balanceSats: Sats | null;
  totalReceivedSats: Sats | null;
  totalSentSats: Sats | null;
  txCount: number | null;
  mempoolBalanceDeltaSats: Sats | null;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
}

// ---------------------------------------------------------------------------
// Transactions (UTXO model)
// ---------------------------------------------------------------------------

export interface TxInput {
  /** Position in the transaction's vin. */
  index: number;
  /** Outpoint being spent. `null` for coinbase. */
  prevTxid: string | null;
  prevVout: number | null;
  /** Address of the spent output; `null` for coinbase or non-standard scripts. */
  address: string | null;
  /** Value of the spent output; `null` when the provider did not report it. */
  valueSats: Sats | null;
  isCoinbase: boolean;
}

export interface TxOutput {
  /** Position in the transaction's vout. */
  index: number;
  /** `null` for OP_RETURN / non-standard scripts. */
  address: string | null;
  valueSats: Sats;
  scriptType: string | null;
  /** Spending tx if known; `undefined` = not reported, `null` = known unspent. */
  spentByTxid?: string | null;
}

export type TxStatus = "confirmed" | "mempool";

export interface BitcoinTransaction {
  txid: string;
  status: TxStatus;
  /** Block time (confirmed) or first-seen time (mempool) in unix seconds. */
  timestamp: number | null;
  blockHeight: number | null;
  blockHash: string | null;
  /** Confirmation count at fetch time; 0 for mempool. `null` if unknown. */
  confirmations: number | null;
  feeSats: Sats | null;
  inputs: TxInput[];
  outputs: TxOutput[];
  /** Whether the provider returned the full input/output set (some APIs truncate). */
  complete: boolean;
  provider: ProviderId;
  provenance: Provenance;
}

export interface AddressTransactionsPage {
  address: string;
  transactions: BitcoinTransaction[];
  /** Opaque cursor for the next page; `null` when no more data. */
  nextCursor: string | null;
  totalCount: number | null;
  /**
   * Set when the provider that issued the cursor could not serve this page and another provider
   * (which cannot continue a foreign cursor) restarted the history from the beginning. Callers
   * that page through history must deduplicate by txid.
   */
  restartedFrom?: ProviderId;
}

export interface AddressTransactionsOptions {
  /** Opaque provider cursor (from a previous page). */
  cursor?: string | null;
  limit?: number;
  includeMempool?: boolean;
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

export type NodeVisualState = "default" | "selected" | "highlighted" | "dimmed" | "hidden";

export interface GraphNode {
  /** AddressNode.id or `tx:${txid}` for transaction nodes in the bipartite view. */
  addressId: string;
  positionX: number;
  positionY: number;
  visualState: NodeVisualState;
}

export type EdgeDirection = "forward" | "backward" | "bidirectional";

/**
 * Simplified address→address edge, derived from the bipartite graph.
 * `totalValueSats` is the sum of outputs paid to `target` in transactions in which
 * `source` appeared as an input. It is NOT a claim that `source` funded that value.
 */
export interface GraphEdge {
  sourceAddressId: string;
  targetAddressId: string;
  transactionIds: string[];
  totalValueSats: Sats;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
  direction: EdgeDirection;
}

// ---------------------------------------------------------------------------
// Persistence-level aggregates
// ---------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GraphSnapshot {
  id: string;
  projectId: string;
  name: string;
  createdAt: number;
  addresses: string[];
  txids: string[];
  nodes: GraphNode[];
  viewMode: "bipartite" | "address";
}

export type ExplorationJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type ExplorationJobKind = "explore" | "trace";

export interface ExplorationJob {
  id: string;
  projectId: string | null;
  kind: ExplorationJobKind;
  status: ExplorationJobStatus;
  /** Validated job parameters (trace/explore request). */
  params: unknown;
  progress: { processedAddresses: number; discoveredAddresses: number; processedTransactions: number; currentDepth: number };
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export function addressNodeId(network: BitcoinNetwork, address: string): string {
  return `${network}:${address}`;
}

export function clusterKey(provider: ProviderId, externalClusterId: string): string {
  return `${provider}:${externalClusterId}`;
}
