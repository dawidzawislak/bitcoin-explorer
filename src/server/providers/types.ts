import type {
  AddressInfo,
  AddressLabel,
  AddressTransactionsOptions,
  AddressTransactionsPage,
  BitcoinTransaction,
  ClusterAddressesPage,
  ClusterAssignment,
  ProviderId,
} from "@/domain/models";

/** Capabilities a provider may implement. Selection and fallback are per capability. */
export const CAPABILITIES = [
  "addressInfo",
  "addressTransactions",
  "transaction",
  "walletCluster",
  "clusterAddresses",
  "addressLabels",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type ProviderCapabilities = Readonly<Record<Capability, boolean>>;

export function capabilities(list: readonly Capability[]): ProviderCapabilities {
  return Object.fromEntries(CAPABILITIES.map((c) => [c, list.includes(c)])) as Record<Capability, boolean>;
}

/** Per-call context passed by the manager (abort/timeout). */
export interface ProviderCallContext {
  signal: AbortSignal;
}

export interface ClusterAddressesOptions {
  offset?: number;
  limit?: number;
}

/**
 * Data provider contract. Methods return NORMALISED domain objects; raw provider
 * formats never leave the adapter. Optional methods must exist iff the matching
 * capability flag is true.
 *
 * Conventions:
 * - Return `null` when the provider authoritatively has no data (e.g. address not in any cluster).
 * - Throw `ProviderError` for failures; the manager decides on retries/fallback.
 */
export interface BitcoinDataProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities;

  getAddressInfo?(address: string, ctx: ProviderCallContext): Promise<AddressInfo>;
  getAddressTransactions?(
    address: string,
    options: AddressTransactionsOptions,
    ctx: ProviderCallContext,
  ): Promise<AddressTransactionsPage>;
  getTransaction?(txid: string, ctx: ProviderCallContext): Promise<BitcoinTransaction>;
  getWalletCluster?(address: string, ctx: ProviderCallContext): Promise<ClusterAssignment | null>;
  getClusterAddresses?(
    clusterId: string,
    options: ClusterAddressesOptions,
    ctx: ProviderCallContext,
  ): Promise<ClusterAddressesPage | null>;
  getAddressLabels?(address: string, ctx: ProviderCallContext): Promise<AddressLabel[]>;

  /**
   * Optional batch form of walletCluster + addressLabels (an optimisation, not a capability):
   * one request for many addresses. Must return an entry for every requested address.
   */
  getAttributionBatch?(addresses: string[], ctx: ProviderCallContext): Promise<Map<string, { walletCluster: ClusterAssignment | null; addressLabels: AddressLabel[] }>>;

  /** Lightweight liveness probe. Should be cheap in API quota. */
  healthCheck(ctx: ProviderCallContext): Promise<{ ok: boolean; detail?: string; chainTipHeight?: number }>;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ProviderErrorKind =
  | "timeout"
  | "rate_limited"
  | "not_found"
  | "unavailable"
  | "bad_response"
  | "unauthorized"
  | "unsupported"
  | "circuit_open"
  | "config";

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(["timeout", "rate_limited", "unavailable"]);
/** Errors that indicate the provider is unhealthy (count towards the circuit breaker). */
const UNHEALTHY: ReadonlySet<ProviderErrorKind> = new Set([
  "timeout",
  "rate_limited",
  "unavailable",
  "bad_response",
  "unauthorized",
]);

export class ProviderError extends Error {
  readonly retryable: boolean;
  readonly countsAsFailure: boolean;
  constructor(
    readonly provider: ProviderId,
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
    /** Suggested wait before retrying (ms), e.g. from Retry-After. */
    readonly retryAfterMs?: number,
  ) {
    super(`[${provider}] ${kind}: ${message}`);
    this.name = "ProviderError";
    this.retryable = RETRYABLE.has(kind);
    this.countsAsFailure = UNHEALTHY.has(kind);
  }
}

export function isProviderError(e: unknown): e is ProviderError {
  return e instanceof ProviderError;
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export type CircuitState = "closed" | "open" | "half_open";

export interface ProviderHealth {
  provider: ProviderId;
  displayName: string;
  enabled: boolean;
  capabilities: ProviderCapabilities;
  circuit: CircuitState;
  /** Successful/failed calls since process start. */
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  /** Exponential moving average latency (ms) of successful calls. */
  avgLatencyMs: number | null;
  /** Result of the most recent explicit health probe. */
  lastProbe: { ok: boolean; at: number; detail?: string; chainTipHeight?: number } | null;
}
