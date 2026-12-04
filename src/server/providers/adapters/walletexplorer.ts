import type { AddressLabel, AddressTransactionsOptions, AddressTransactionsPage, ClusterAssignment } from "@/domain/models";
import { sleep } from "@/server/infra/rate-limiter";
import { fetchJson, type FetchLike, resourceOf } from "../http";
import { nowSeconds } from "../normalization/common";
import { normalization } from "../normalization";
import { type BitcoinDataProvider, capabilities, type ClusterAddressesOptions, type ProviderCallContext } from "../types";


export interface WalletExplorerConfig {
  baseUrl: string;
  /** Optional client identifier, appended as `caller=` if set (not required by current API). */
  caller?: string;
  fetchImpl?: FetchLike;
  /**
   * Minimum spacing between HTTP requests from this adapter (ms). One chain-data call can need
   * several requests (address page + one per tx), which the manager's per-call limiter can't see.
   */
  minRequestIntervalMs?: number;
  /** Max transactions fetched in detail per address page (each costs one request). */
  txDetailsPerPage?: number;
}

/**
 * WalletExplorer: primary source for wallet clusters, cluster address lists and wallet labels.
 * Also implements chain-data capabilities as a slow LAST-RESORT fallback: confirmed blocks only,
 * lagging the chain tip, no input outpoints, one request per transaction.
 */
export class WalletExplorerProvider implements BitcoinDataProvider {
  readonly id = "walletexplorer" as const;
  readonly displayName = "WalletExplorer";
  readonly capabilities = capabilities([
    "walletCluster",
    "clusterAddresses",
    "addressLabels",
    "addressInfo",
    "addressTransactions",
    "transaction",
  ]);
  private readonly n = normalization.walletexplorer;
  /**
   * Cluster and label capabilities are both served by `address-lookup`. Sharing the
   * (in-flight or recent) response halves the request count against WalletExplorer.
   */
  private readonly lookups = new Map<string, { at: number; promise: Promise<{ raw: unknown; resource: string }> }>();
  private static readonly LOOKUP_REUSE_MS = 60_000;

  constructor(private readonly config: WalletExplorerConfig) {}

  private lookup(address: string, ctx: ProviderCallContext) {
    const now = Date.now();
    for (const [k, v] of this.lookups) if (now - v.at > WalletExplorerProvider.LOOKUP_REUSE_MS) this.lookups.delete(k);
    const hit = this.lookups.get(address);
    if (hit) return hit.promise;
    const promise = this.get("/address-lookup", { address }, ctx);
    this.lookups.set(address, { at: now, promise });
    promise.catch(() => this.lookups.delete(address));
    return promise;
  }

  /** Serialises requests and spaces them by `minRequestIntervalMs`. */
  private gate: Promise<void> = Promise.resolve();
  private throttle(signal: AbortSignal): Promise<void> {
    const interval = this.config.minRequestIntervalMs ?? 0;
    if (interval <= 0) return Promise.resolve();
    const turn = this.gate.then(() => sleep(0, signal));
    this.gate = turn.then(() => sleep(interval)).catch(() => undefined);
    return turn;
  }

  private async get(path: string, params: Record<string, string>, ctx: ProviderCallContext) {
    await this.throttle(ctx.signal);
    const u = new URL(this.config.baseUrl.replace(/\/$/, "") + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (this.config.caller) u.searchParams.set("caller", this.config.caller);
    const raw = await fetchJson(this.id, u.toString(), { signal: ctx.signal, fetchImpl: this.config.fetchImpl });
    return { raw, resource: resourceOf(u.toString()) };
  }

  async getWalletCluster(address: string, ctx: ProviderCallContext) {
    const { raw, resource } = await this.lookup(address, ctx);
    return this.n.normalizeWalletExplorerLookup(raw, address, nowSeconds(), resource);
  }

  async getAddressLabels(address: string, ctx: ProviderCallContext) {
    const { raw, resource } = await this.lookup(address, ctx);
    return this.n.normalizeWalletExplorerLabels(raw, nowSeconds(), resource);
  }

  /**
   * `clusterId` is the WalletExplorer wallet id. The API requires `from` to be a multiple of
   * 100, so offsets are rounded down and page sizes rounded UP to a multiple of 100 — this keeps
   * `nextOffset` aligned and pagination from looping.
   */
  async getClusterAddresses(clusterId: string, options: ClusterAddressesOptions, ctx: ProviderCallContext) {
    const from = Math.floor(Math.max(0, options.offset ?? 0) / 100) * 100;
    const count = Math.min(1000, Math.max(100, Math.ceil((options.limit ?? 100) / 100) * 100));
    const { raw, resource } = await this.get(
      "/wallet-addresses",
      { wallet: clusterId, from: String(from), count: String(count) },
      ctx,
    );
    return this.n.normalizeWalletExplorerWalletAddresses(raw, from, nowSeconds(), resource);
  }

  /** Addresses per `/addresses-lookup` request (keeps the URL ~6 KB). */
  static readonly BATCH_SIZE = 100;

  async getAttributionBatch(addresses: string[], ctx: ProviderCallContext) {
    const out = new Map<string, { walletCluster: ClusterAssignment | null; addressLabels: AddressLabel[] }>();
    const unique = [...new Set(addresses)];
    for (let i = 0; i < unique.length; i += WalletExplorerProvider.BATCH_SIZE) {
      const chunk = unique.slice(i, i + WalletExplorerProvider.BATCH_SIZE);
      const { raw, resource } = await this.get("/addresses-lookup", { addresses: chunk.join(",") }, ctx);
      // Provenance resource: don't embed 100 addresses.
      const res = resource.split("?")[0] + `?addresses=<${chunk.length}>`;
      for (const [a, r] of this.n.normalizeWalletExplorerBatch(raw, chunk, nowSeconds(), res)) out.set(a, r);
    }
    return out;
  }

  async getAddressInfo(address: string, ctx: ProviderCallContext) {
    const { raw } = await this.get("/address", { address, from: "0", count: "1" }, ctx);
    return this.n.normalizeWalletExplorerAddressInfo(raw, address, "mainnet");
  }

  async getTransaction(txid: string, ctx: ProviderCallContext) {
    const { raw, resource } = await this.get("/tx", { txid }, ctx);
    return this.n.normalizeWalletExplorerTx(raw, nowSeconds(), resource);
  }

  /**
   * Cursor = absolute offset in the newest-first history. The API only lists txids (and needs
   * `from` in multiples of 100), so each page fetches at most `txDetailsPerPage` transactions
   * in detail. Mempool transactions are never included (WalletExplorer indexes blocks only).
   */
  async getAddressTransactions(address: string, options: AddressTransactionsOptions, ctx: ProviderCallContext): Promise<AddressTransactionsPage> {
    const offset = Math.max(0, Number(options.cursor ?? 0) || 0);
    const from = Math.floor(offset / 100) * 100;
    const { raw } = await this.get("/address", { address, from: String(from), count: "100" }, ctx);
    const { txids, total } = this.n.walletExplorerAddressTxids(raw);
    const perPage = Math.max(1, Math.min(options.limit ?? 25, this.config.txDetailsPerPage ?? 3));
    const slice = txids.slice(offset - from, offset - from + perPage);
    const transactions = [];
    for (const txid of slice) transactions.push(await this.getTransaction(txid, ctx));
    const next = offset + slice.length;
    return {
      address,
      transactions,
      nextCursor: slice.length > 0 && (total === null ? slice.length === perPage : next < total) ? String(next) : null,
      totalCount: total,
    };
  }

  async healthCheck(ctx: ProviderCallContext) {
    // Genesis coinbase address: always present, cheap lookup.
    const { raw } = await this.get("/address-lookup", { address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" }, ctx);
    const updated = (raw as { updated_to_block?: number }).updated_to_block;
    return { ok: typeof updated === "number", chainTipHeight: updated, detail: updated ? `indexed to block ${updated}` : undefined };
  }
}
