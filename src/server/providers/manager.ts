import type {
  AddressInfo,
  AddressLabel,
  AddressTransactionsOptions,
  AddressTransactionsPage,
  BitcoinTransaction,
  ClusterAddressesPage,
  ClusterAssignment,
  Provenance,
  ProviderId,
} from "@/domain/models";
import type { Cache } from "@/server/infra/cache";
import { CircuitBreaker, type CircuitBreakerOptions } from "@/server/infra/circuit-breaker";
import { acquireWithWait, type RateLimiter, sleep } from "@/server/infra/rate-limiter";
import { type CacheTtlPolicy, DEFAULT_CACHE_TTL, transactionTtl } from "./cache-policy";
import { ProviderHealthTracker } from "./health";
import { normalization } from "./normalization";
import type { ProviderRegistration, ProviderRegistry } from "./registry";
import {
  type BitcoinDataProvider,
  type Capability,
  CAPABILITIES,
  isProviderError,
  type ProviderCallContext,
  ProviderError,
  type ProviderErrorKind,
  type ProviderHealth,
} from "./types";

export interface ProviderManagerOptions {
  /** Per-capability provider order. First = preferred. */
  priorities: Record<Capability, ProviderId[]>;
  timeoutMs: number;
  /** Retries per provider for retryable errors (0 = single attempt). */
  maxRetries: number;
  retryBaseDelayMs: number;
  /** Max time to wait for a rate-limit token before moving to the next provider. */
  rateLimitMaxWaitMs: number;
  circuit: CircuitBreakerOptions;
  cacheTtl?: CacheTtlPolicy;
}

export interface AttemptRecord {
  provider: ProviderId;
  outcome: "success" | "error" | "skipped";
  errorKind?: ProviderErrorKind;
  message?: string;
  durationMs: number;
  retries: number;
}

export interface ProviderResult<T> {
  data: T;
  provenance: Provenance;
  attempts: AttemptRecord[];
}

/** Thrown when no provider could serve a request. */
export class ProviderUnavailableError extends Error {
  constructor(
    readonly capability: Capability,
    readonly attempts: AttemptRecord[],
  ) {
    const summary = attempts.map((a) => `${a.provider}:${a.errorKind ?? a.outcome}`).join(", ") || "no provider configured";
    super(`No provider could serve ${capability} (${summary})`);
    this.name = "ProviderUnavailableError";
  }

  /** True when every attempted provider authoritatively reported "not found". */
  get notFound(): boolean {
    const tried = this.attempts.filter((a) => a.outcome === "error");
    return tried.length > 0 && tried.every((a) => a.errorKind === "not_found");
  }
}

interface CachedEntry<T> {
  data: T;
  provenance: Provenance;
}

type Call<T> = (provider: BitcoinDataProvider, ctx: ProviderCallContext) => Promise<T>;

/**
 * Orchestrates provider calls: capability-based selection in priority order, fallback,
 * per-request timeout, bounded retries with backoff, circuit breaking, outbound rate
 * limiting, response caching and provenance stamping.
 *
 * Business logic must call providers only through this class.
 */
export class ProviderManager {
  readonly health: ProviderHealthTracker;
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly ttl: CacheTtlPolicy;

  constructor(
    private readonly registry: ProviderRegistry,
    private readonly cache: Cache,
    private readonly rateLimiter: RateLimiter,
    private readonly options: ProviderManagerOptions,
    private readonly now: () => number = Date.now,
  ) {
    this.health = new ProviderHealthTracker(now);
    this.ttl = options.cacheTtl ?? DEFAULT_CACHE_TTL;
  }

  /**
   * Circuit breakers are kept per provider AND capability group, so e.g. slow chain-data calls
   * to WalletExplorer (fallback use) cannot block its cluster/label lookups (primary use).
   */
  private breaker(id: ProviderId, group: CapabilityGroup): CircuitBreaker {
    const key = `${id}|${group}`;
    let b = this.breakers.get(key);
    if (!b) {
      b = new CircuitBreaker(this.options.circuit, this.now);
      this.breakers.set(key, b);
    }
    return b;
  }

  /** Calls one provider with rate limit, circuit breaker, timeout and retries. */
  private async callProvider<T>(
    reg: ProviderRegistration,
    capability: Capability,
    call: Call<T>,
    outerSignal?: AbortSignal,
    rateLimitWaitMs = this.options.rateLimitMaxWaitMs,
  ): Promise<{ data: T; attempt: AttemptRecord }> {
    const id = reg.provider.id;
    const started = this.now();
    const breaker = this.breaker(id, capabilityGroup(capability));
    const fail = (kind: ProviderErrorKind, message: string, retries: number, outcome: AttemptRecord["outcome"] = "error") => {
      const attempt: AttemptRecord = { provider: id, outcome, errorKind: kind, message, durationMs: this.now() - started, retries };
      return Object.assign(new ProviderError(id, kind, message), { attempt });
    };

    if (!breaker.tryAcquire()) throw fail("circuit_open", "circuit breaker open", 0, "skipped");

    const gotToken = await acquireWithWait(this.rateLimiter, `provider:${id}`, reg.rateLimit, rateLimitWaitMs, outerSignal).catch(
      () => false,
    );
    if (!gotToken) {
      breaker.recordNeutral();
      throw fail("rate_limited", "local rate limit budget exhausted", 0, "skipped");
    }

    let retries = 0;
    for (;;) {
      const t0 = this.now();
      const timeout = AbortSignal.timeout(this.options.timeoutMs);
      const signal = outerSignal ? AbortSignal.any([timeout, outerSignal]) : timeout;
      try {
        const data = await call(reg.provider, { signal });
        this.health.recordSuccess(id, this.now() - t0);
        breaker.recordSuccess();
        return { data, attempt: { provider: id, outcome: "success", durationMs: this.now() - started, retries } };
      } catch (raw) {
        const err = toProviderError(id, raw, timeout);
        if (outerSignal?.aborted) {
          breaker.recordNeutral();
          throw raw;
        }
        if (err.countsAsFailure) this.health.recordFailure(id, err.message);
        if (err.retryable && retries < this.options.maxRetries) {
          const backoff = err.retryAfterMs ?? this.options.retryBaseDelayMs * 2 ** retries * (0.75 + Math.random() * 0.5);
          retries++;
          await sleep(Math.min(backoff, this.options.timeoutMs), outerSignal);
          continue;
        }
        if (err.countsAsFailure) breaker.recordFailure();
        else breaker.recordNeutral();
        throw fail(err.kind, err.message, retries);
      }
    }
  }

  /**
   * First-success execution across providers in priority order, with caching.
   * `ttlFor` decides the cache TTL from the result (0 = don't cache).
   */
  private async firstSuccess<T>(
    capability: Capability,
    cacheKey: string | null,
    ttlFor: (data: T) => number,
    call: Call<T>,
    signal?: AbortSignal,
    opts: { order?: (regs: ProviderRegistration[]) => ProviderRegistration[]; rateLimitWaitMs?: number } = {},
  ): Promise<ProviderResult<T>> {
    const key = cacheKey ? `${capability}:${cacheKey}` : null;
    if (key) {
      const hit = await this.cache.get<CachedEntry<T>>(key).catch(() => undefined);
      if (hit) return { data: hit.data, provenance: { ...hit.provenance, cached: true }, attempts: [] };
    }

    const ordered = this.registry.forCapability(capability, this.options.priorities[capability] ?? []);
    const providers = opts.order ? opts.order(ordered) : ordered;
    const attempts: AttemptRecord[] = [];
    for (const reg of providers) {
      try {
        const { data, attempt } = await this.callProvider(reg, capability, call, signal, opts.rateLimitWaitMs);
        attempts.push(attempt);
        const failedBefore = attempts.filter((a) => a.outcome !== "success").map((a) => a.provider);
        const provenance: Provenance = {
          ...(extractProvenance(data) ?? {
            provider: reg.provider.id,
            kind: "reported",
            fetchedAt: Math.floor(this.now() / 1000),
            cached: false,
          }),
          cached: false,
          ...(failedBefore.length ? { fallbackFrom: failedBefore } : {}),
        };
        if (key) {
          const ttl = ttlFor(data);
          if (ttl > 0) await this.cache.set<CachedEntry<T>>(key, { data, provenance }, ttl).catch(() => undefined);
        }
        return { data, provenance, attempts };
      } catch (e) {
        if (signal?.aborted) throw e;
        attempts.push((e as { attempt?: AttemptRecord }).attempt ?? { provider: reg.provider.id, outcome: "error", message: String(e), durationMs: 0, retries: 0 });
      }
    }
    throw new ProviderUnavailableError(capability, attempts);
  }

  /** Queries ALL providers with the capability and returns every successful result. */
  private async allProviders<T>(
    capability: Capability,
    cacheKey: string,
    ttl: number,
    call: Call<T>,
    signal?: AbortSignal,
  ): Promise<{ results: ProviderResult<T>[]; attempts: AttemptRecord[] }> {
    const providers = this.registry.forCapability(capability, this.options.priorities[capability] ?? []);
    const settled = await Promise.all(
      providers.map(async (reg) => {
        const key = `${capability}:${reg.provider.id}:${cacheKey}`;
        const hit = await this.cache.get<CachedEntry<T>>(key).catch(() => undefined);
        if (hit) {
          return { result: { data: hit.data, provenance: { ...hit.provenance, cached: true }, attempts: [] } as ProviderResult<T>, attempt: null };
        }
        try {
          const { data, attempt } = await this.callProvider(reg, capability, call, signal);
          const provenance: Provenance = { provider: reg.provider.id, kind: "reported", fetchedAt: Math.floor(this.now() / 1000), cached: false };
          await this.cache.set<CachedEntry<T>>(key, { data, provenance }, ttl).catch(() => undefined);
          return { result: { data, provenance, attempts: [attempt] }, attempt };
        } catch (e) {
          if (signal?.aborted) throw e;
          return { result: null, attempt: (e as { attempt?: AttemptRecord }).attempt ?? null };
        }
      }),
    );
    const results = settled.flatMap((s) => (s.result ? [s.result] : []));
    const attempts = settled.flatMap((s) => (s.attempt ? [s.attempt] : []));
    if (results.length === 0 && providers.length > 0 && attempts.some((a) => a.outcome !== "success")) {
      throw new ProviderUnavailableError(capability, attempts);
    }
    return { results, attempts };
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  getAddressInfo(address: string, signal?: AbortSignal): Promise<ProviderResult<AddressInfo>> {
    return this.firstSuccess("addressInfo", address, () => this.ttl.addressInfo, (p, ctx) => p.getAddressInfo!(address, ctx), signal);
  }

  /**
   * Cursors are provider-specific ("tokenview:2", "esplora@host:<txid>"). Providers that can
   * continue the cursor (same family) are tried first. If none can, the next provider restarts
   * the history from the beginning and the page is marked `restartedFrom` — callers deduplicate
   * by txid. This keeps paging working when the cursor's provider is rate limited or down.
   *
   * `rateLimitWaitMs`: how long to wait for a local rate-limit token before skipping a provider
   * (background jobs pass a long wait; interactive requests use the short default).
   */
  getAddressTransactions(
    address: string,
    options: AddressTransactionsOptions = {},
    signal?: AbortSignal,
    callOptions: { rateLimitWaitMs?: number } = {},
  ): Promise<ProviderResult<AddressTransactionsPage>> {
    const parsed = parseCursor(options.cursor);
    const key = `${address}:${options.cursor ?? ""}:${options.limit ?? ""}:${options.includeMempool ?? true}`;
    const call: Call<AddressTransactionsPage> = async (p, ctx) => {
      const compatible = !parsed || sameCursorFamily(parsed.provider, p.id);
      const page = await p.getAddressTransactions!(address, { ...options, cursor: compatible ? (parsed?.cursor ?? null) : null }, ctx);
      return {
        ...page,
        nextCursor: page.nextCursor ? `${p.id}:${page.nextCursor}` : null,
        ...(compatible ? {} : { restartedFrom: parsed!.provider }),
      };
    };
    return this.firstSuccess(
      "addressTransactions",
      key,
      (page) => (page.transactions.some((t) => t.status === "mempool") ? this.ttl.mempoolTransaction : this.ttl.addressTransactions),
      call,
      signal,
      {
        rateLimitWaitMs: callOptions.rateLimitWaitMs,
        // Cursor-compatible providers first (stable sort keeps configured priority otherwise).
        order: parsed ? (regs) => [...regs].sort((a, b) => Number(!sameCursorFamily(parsed.provider, a.provider.id)) - Number(!sameCursorFamily(parsed.provider, b.provider.id))) : undefined,
      },
    );
  }

  getTransaction(txid: string, signal?: AbortSignal): Promise<ProviderResult<BitcoinTransaction>> {
    return this.firstSuccess("transaction", txid, (tx) => transactionTtl(tx, this.ttl), (p, ctx) => p.getTransaction!(txid, ctx), signal);
  }

  /** Cluster assignments from every enabled cluster provider (each with its own provenance). */
  async getWalletClusters(address: string, signal?: AbortSignal) {
    const { results, attempts } = await this.allProviders(
      "walletCluster",
      address,
      this.ttl.cluster,
      (p, ctx) => p.getWalletCluster!(address, ctx),
      signal,
    );
    const assignments: ClusterAssignment[] = results.flatMap((r) =>
      r.data ? [{ ...r.data, provenance: { ...r.data.provenance, cached: r.provenance.cached } }] : [],
    );
    return { assignments, attempts };
  }

  /**
   * Batch-prefetches cluster + label data for many addresses from attribution providers that
   * support it (WalletExplorer: 100 addresses per request instead of one request each). Results
   * are written under the same cache keys as the single-address calls, so subsequent
   * getWalletClusters / getAddressLabels are cache hits.
   */
  async prefetchAttribution(addresses: string[], signal?: AbortSignal): Promise<{ requested: number; fetched: number; alreadyCached: number; attempts: AttemptRecord[] }> {
    const unique = [...new Set(addresses)];
    const regs = this.registry
      .forCapability("walletCluster", this.options.priorities.walletCluster ?? [])
      .filter((r) => r.provider.getAttributionBatch && r.provider.capabilities.addressLabels);
    const attempts: AttemptRecord[] = [];
    let fetched = 0;
    let alreadyCached = 0;
    for (const reg of regs) {
      const id = reg.provider.id;
      const missing: string[] = [];
      for (const a of unique) {
        const [c, l] = await Promise.all([
          this.cache.get(`walletCluster:${id}:${a}`).catch(() => undefined),
          this.cache.get(`addressLabels:${id}:${a}`).catch(() => undefined),
        ]);
        if (c && l) alreadyCached++;
        else missing.push(a);
      }
      if (missing.length === 0) continue;
      try {
        const { data, attempt } = await this.callProvider(reg, "walletCluster", (p, ctx) => p.getAttributionBatch!(missing, ctx), signal);
        attempts.push(attempt);
        const provenance: Provenance = { provider: id, kind: "reported", fetchedAt: Math.floor(this.now() / 1000), cached: false };
        for (const [a, r] of data) {
          await Promise.all([
            this.cache.set(`walletCluster:${id}:${a}`, { data: r.walletCluster, provenance }, this.ttl.cluster).catch(() => undefined),
            this.cache.set(`addressLabels:${id}:${a}`, { data: r.addressLabels, provenance }, this.ttl.labels).catch(() => undefined),
          ]);
          fetched++;
        }
      } catch (e) {
        if (signal?.aborted) throw e;
        const attempt = (e as { attempt?: AttemptRecord }).attempt;
        if (attempt) attempts.push(attempt);
      }
    }
    return { requested: unique.length, fetched, alreadyCached, attempts };
  }

  /** Labels from every enabled label provider, deduplicated. */
  async getAddressLabels(address: string, signal?: AbortSignal) {
    const { results, attempts } = await this.allProviders(
      "addressLabels",
      address,
      this.ttl.labels,
      (p, ctx) => p.getAddressLabels!(address, ctx),
      signal,
    );
    const labels: AddressLabel[] = normalization.dedupeLabels(
      results.flatMap((r) => r.data.map((l) => ({ ...l, provenance: { ...l.provenance, cached: r.provenance.cached } }))),
    );
    return { labels, attempts };
  }

  /** `clusterId` is the local id `${provider}:${externalId}`; routed to that provider only. */
  async getClusterAddresses(
    clusterId: string,
    options: { offset?: number; limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<ProviderResult<ClusterAddressesPage | null>> {
    const sep = clusterId.indexOf(":");
    if (sep < 0) throw new ProviderUnavailableError("clusterAddresses", []);
    const provider = clusterId.slice(0, sep) as ProviderId;
    const external = clusterId.slice(sep + 1);
    const reg = this.registry.get(provider);
    if (!reg || !reg.enabled || !reg.provider.capabilities.clusterAddresses) {
      throw new ProviderUnavailableError("clusterAddresses", [
        { provider, outcome: "skipped", errorKind: "unsupported", message: "cluster provider not available", durationMs: 0, retries: 0 },
      ]);
    }
    const key = `clusterAddresses:${clusterId}:${options.offset ?? 0}:${options.limit ?? ""}`;
    const hit = await this.cache.get<CachedEntry<ClusterAddressesPage | null>>(key).catch(() => undefined);
    if (hit) return { data: hit.data, provenance: { ...hit.provenance, cached: true }, attempts: [] };
    try {
      const { data, attempt } = await this.callProvider(reg, "clusterAddresses", (p, ctx) => p.getClusterAddresses!(external, options, ctx), signal);
      const provenance: Provenance = { provider, kind: "reported", fetchedAt: Math.floor(this.now() / 1000), cached: false };
      await this.cache.set(key, { data, provenance }, this.ttl.cluster).catch(() => undefined);
      return { data, provenance, attempts: [attempt] };
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ProviderUnavailableError("clusterAddresses", [(e as { attempt: AttemptRecord }).attempt]);
    }
  }

  /** Health snapshot for every registered provider (does not call providers). */
  getHealth(): ProviderHealth[] {
    return this.registry.list().map((reg) => {
      // Report the worst state across the provider's capability groups.
      const groups = (["chain", "attribution"] as const).filter((g) => CAPABILITIES.some((c) => capabilityGroup(c) === g && reg.provider.capabilities[c]));
      const bs = groups.map((g) => this.breaker(reg.provider.id, g));
      const rank = { closed: 0, half_open: 1, open: 2 } as const;
      const worst = bs.reduce((w, b) => (rank[b.getState()] > rank[w.getState()] ? b : w), bs[0] ?? this.breaker(reg.provider.id, "chain"));
      return {
        provider: reg.provider.id,
        displayName: reg.provider.displayName,
        enabled: reg.enabled,
        capabilities: reg.provider.capabilities,
        circuit: worst.getState(),
        consecutiveFailures: Math.max(0, ...bs.map((b) => b.getConsecutiveFailures())),
        ...this.health.snapshot(reg.provider.id),
      };
    });
  }

  /** Actively probes every enabled provider (bypasses rate limiter & breaker). */
  async probeAll(): Promise<ProviderHealth[]> {
    await Promise.all(
      this.registry
        .list()
        .filter((r) => r.enabled)
        .map(async (reg) => {
          try {
            const r = await reg.provider.healthCheck({ signal: AbortSignal.timeout(this.options.timeoutMs) });
            this.health.recordProbe(reg.provider.id, r);
          } catch (e) {
            this.health.recordProbe(reg.provider.id, { ok: false, detail: (e as Error).message });
          }
        }),
    );
    return this.getHealth();
  }

  /** Effective provider order per capability (for diagnostics/UI). */
  describeRouting(): Record<Capability, ProviderId[]> {
    return Object.fromEntries(
      CAPABILITIES.map((c) => [c, this.registry.forCapability(c, this.options.priorities[c] ?? []).map((r) => r.provider.id)]),
    ) as Record<Capability, ProviderId[]>;
  }
}

function toProviderError(id: ProviderId, raw: unknown, timeout: AbortSignal): ProviderError {
  if (isProviderError(raw)) return raw;
  if (timeout.aborted) return new ProviderError(id, "timeout", "request timed out");
  // Unexpected exceptions in an adapter (e.g. amount parsing) are treated as bad responses.
  return new ProviderError(id, "bad_response", raw instanceof Error ? raw.message : String(raw));
}

function extractProvenance(data: unknown): Provenance | null {
  if (data && typeof data === "object" && "provenance" in data) return (data as { provenance: Provenance }).provenance;
  return null;
}

/** Cursor format: `<providerId>:<providerCursor>`. Provider ids may contain ":" (host:port); cursors never do. */
export function parseCursor(cursor: string | null | undefined): { provider: ProviderId; cursor: string } | null {
  if (!cursor) return null;
  const i = cursor.lastIndexOf(":");
  if (i < 0) return null;
  return { provider: cursor.slice(0, i) as ProviderId, cursor: cursor.slice(i + 1) };
}

/**
 * Whether a pagination cursor issued by provider `a` can be used with provider `b`.
 * Esplora cursors are a txid (last seen confirmed tx), valid on any Esplora server, so
 * paging can fall back between Esplora instances.
 */
export function sameCursorFamily(a: ProviderId, b: ProviderId): boolean {
  const family = (id: ProviderId) => (id === "esplora" || id.startsWith("esplora@") ? "esplora" : id);
  return family(a) === family(b);
}

type CapabilityGroup = "chain" | "attribution";
function capabilityGroup(c: Capability): CapabilityGroup {
  return c === "walletCluster" || c === "clusterAddresses" || c === "addressLabels" ? "attribution" : "chain";
}
