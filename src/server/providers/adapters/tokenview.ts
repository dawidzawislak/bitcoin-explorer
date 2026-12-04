import type { AddressTransactionsOptions } from "@/domain/models";
import { fetchJson, type FetchLike, resourceOf } from "../http";
import { nowSeconds } from "../normalization/common";
import { normalization } from "../normalization";
import { TOKENVIEW_MAX_PAGE_SIZE } from "../normalization/tokenview";
import { type BitcoinDataProvider, capabilities, type ProviderCallContext, ProviderError } from "../types";

export interface TokenviewConfig {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: FetchLike;
}

/** Tokenview: primary chain-data provider (address stats, address txs, tx details). Mainnet only. */
export class TokenviewProvider implements BitcoinDataProvider {
  readonly id = "tokenview" as const;
  readonly displayName = "Tokenview";
  readonly capabilities = capabilities(["addressInfo", "addressTransactions", "transaction"]);
  private readonly n = normalization.tokenview;

  constructor(private readonly config: TokenviewConfig) {
    if (!config.apiKey) throw new ProviderError(this.id, "config", "TOKENVIEW_API_KEY is required");
  }

  private url(path: string): string {
    const u = new URL(this.config.baseUrl.replace(/\/$/, "") + path);
    u.searchParams.set("apikey", this.config.apiKey);
    return u.toString();
  }

  private async get(path: string, ctx: ProviderCallContext, what: string) {
    const url = this.url(path);
    const raw = await fetchJson(this.id, url, { signal: ctx.signal, fetchImpl: this.config.fetchImpl });
    return { data: this.n.unwrapTokenview(raw, what), resource: resourceOf(url) };
  }

  async getAddressInfo(address: string, ctx: ProviderCallContext) {
    const { data } = await this.get(`/address/btc/${encodeURIComponent(address)}/1/1`, ctx, "address");
    return this.n.normalizeTokenviewAddressInfo(data, "mainnet");
  }

  async getAddressTransactions(address: string, options: AddressTransactionsOptions, ctx: ProviderCallContext) {
    const page = Math.max(1, Number(options.cursor ?? 1) || 1);
    const size = Math.min(TOKENVIEW_MAX_PAGE_SIZE, Math.max(1, options.limit ?? TOKENVIEW_MAX_PAGE_SIZE));
    const { data, resource } = await this.get(`/address/btc/${encodeURIComponent(address)}/${page}/${size}`, ctx, "address txs");
    const result = this.n.normalizeTokenviewAddressTxs(data, address, page, size, nowSeconds(), resource);
    if (options.includeMempool === false) {
      result.transactions = result.transactions.filter((t) => t.status === "confirmed");
    }
    return result;
  }

  async getTransaction(txid: string, ctx: ProviderCallContext) {
    const { data, resource } = await this.get(`/tx/btc/${encodeURIComponent(txid)}`, ctx, "transaction");
    return this.n.normalizeTokenviewTx(data, nowSeconds(), resource);
  }

  async healthCheck(ctx: ProviderCallContext) {
    const { data } = await this.get(`/coin/latest/btc`, ctx, "latest height");
    const height = typeof data === "number" ? data : Number(data);
    return { ok: Number.isFinite(height) && height > 0, chainTipHeight: Number.isFinite(height) ? height : undefined };
  }
}
