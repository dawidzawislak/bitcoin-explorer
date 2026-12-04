import type { BitcoinNetwork } from "@/domain/address";
import type { AddressTransactionsOptions, ProviderId } from "@/domain/models";
import { fetchJson, fetchText, type FetchLike, resourceOf } from "../http";
import { nowSeconds } from "../normalization/common";
import { normalization } from "../normalization";
import { type BitcoinDataProvider, capabilities, type ProviderCallContext, ProviderError } from "../types";

export interface EsploraConfig {
  baseUrl: string;
  /** Provider id; defaults to "esplora". Use `esplora@<host>` when several instances are registered. */
  id?: ProviderId;
  network: BitcoinNetwork;
  fetchImpl?: FetchLike;
  /** How long to reuse the chain tip height (ms). */
  tipTtlMs?: number;
}

/** Blockstream Esplora (or a self-hosted electrs/esplora instance). Keyless. */
export class EsploraProvider implements BitcoinDataProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities = capabilities(["addressInfo", "addressTransactions", "transaction"]);
  private readonly n = normalization.esplora;
  private tip: { height: number; at: number } | null = null;

  constructor(private readonly config: EsploraConfig) {
    this.id = config.id ?? "esplora";
    let host = config.baseUrl;
    try {
      host = new URL(config.baseUrl).host;
    } catch {}
    this.displayName = `Esplora (${host})`;
  }

  private url(path: string) {
    return this.config.baseUrl.replace(/\/$/, "") + path;
  }

  private async tipHeight(ctx: ProviderCallContext): Promise<number | null> {
    const ttl = this.config.tipTtlMs ?? 30_000;
    if (this.tip && Date.now() - this.tip.at < ttl) return this.tip.height;
    try {
      const text = await fetchText(this.id, this.url("/blocks/tip/height"), { signal: ctx.signal, fetchImpl: this.config.fetchImpl });
      const height = Number(text.trim());
      if (!Number.isFinite(height)) return this.tip?.height ?? null;
      this.tip = { height, at: Date.now() };
      return height;
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "timeout") throw e;
      return this.tip?.height ?? null; // confirmations will be null rather than wrong
    }
  }

  async getAddressInfo(address: string, ctx: ProviderCallContext) {
    const raw = await fetchJson(this.id, this.url(`/address/${encodeURIComponent(address)}`), {
      signal: ctx.signal,
      fetchImpl: this.config.fetchImpl,
      notFoundStatuses: [400, 404],
    });
    return this.n.normalizeEsploraAddress(raw, this.config.network, this.id);
  }

  async getAddressTransactions(address: string, options: AddressTransactionsOptions, ctx: ProviderCallContext) {
    const path = options.cursor
      ? `/address/${encodeURIComponent(address)}/txs/chain/${encodeURIComponent(options.cursor)}`
      : `/address/${encodeURIComponent(address)}/txs`;
    const url = this.url(path);
    const [raw, tip] = await Promise.all([
      fetchJson(this.id, url, { signal: ctx.signal, fetchImpl: this.config.fetchImpl, notFoundStatuses: [400, 404] }),
      this.tipHeight(ctx),
    ]);
    const page = this.n.normalizeEsploraAddressTxs(raw, address, tip, options.includeMempool ?? true, nowSeconds(), resourceOf(url), this.id);
    if (options.limit && page.transactions.length > options.limit) {
      // Esplora page size is fixed; trimming would break cursor semantics, so we only trim
      // when it's the last page.
      if (!page.nextCursor) page.transactions = page.transactions.slice(0, options.limit);
    }
    return page;
  }

  async getTransaction(txid: string, ctx: ProviderCallContext) {
    const url = this.url(`/tx/${encodeURIComponent(txid)}`);
    const [raw, tip] = await Promise.all([
      fetchJson(this.id, url, { signal: ctx.signal, fetchImpl: this.config.fetchImpl, notFoundStatuses: [400, 404] }),
      this.tipHeight(ctx),
    ]);
    return this.n.normalizeEsploraTx(raw, tip, nowSeconds(), resourceOf(url), this.id);
  }

  async healthCheck(ctx: ProviderCallContext) {
    this.tip = null;
    const height = await this.tipHeight(ctx);
    return { ok: height !== null, chainTipHeight: height ?? undefined };
  }
}
