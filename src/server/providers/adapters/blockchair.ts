import type { AddressTransactionsOptions } from "@/domain/models";
import { fetchJson, type FetchLike, resourceOf } from "../http";
import { nowSeconds } from "../normalization/common";
import { normalization } from "../normalization";
import { type BitcoinDataProvider, capabilities, type ProviderCallContext, ProviderError } from "../types";

export interface BlockchairConfig {
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: FetchLike;
}

/** Blockchair has a batch tx endpoint of up to 10 hashes on the free tier. */
const BATCH = 10;

/** Blockchair dashboards API (fallback chain-data provider; API key optional). */
export class BlockchairProvider implements BitcoinDataProvider {
  readonly id = "blockchair" as const;
  readonly displayName = "Blockchair";
  readonly capabilities = capabilities(["addressInfo", "addressTransactions", "transaction"]);
  private readonly n = normalization.blockchair;

  constructor(private readonly config: BlockchairConfig) {}

  private url(path: string, params: Record<string, string> = {}) {
    const u = new URL(this.config.baseUrl.replace(/\/$/, "") + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (this.config.apiKey) u.searchParams.set("key", this.config.apiKey);
    return u.toString();
  }

  private json(url: string, ctx: ProviderCallContext) {
    // Blockchair signals quota problems with 402 (payment required), 429, 430 (IP blacklisted) and 434/435.
    return fetchJson(this.id, url, { signal: ctx.signal, fetchImpl: this.config.fetchImpl, rateLimitStatuses: [402, 429, 430, 434, 435] });
  }

  async getAddressInfo(address: string, ctx: ProviderCallContext) {
    const raw = await this.json(this.url(`/dashboards/address/${encodeURIComponent(address)}`, { limit: "0" }), ctx);
    return this.n.normalizeBlockchairAddress(raw, address, "mainnet").info;
  }

  private async fetchTxs(txids: string[], ctx: ProviderCallContext) {
    const out = [];
    for (let i = 0; i < txids.length; i += BATCH) {
      const chunk = txids.slice(i, i + BATCH);
      const url = this.url(`/dashboards/transactions/${chunk.map(encodeURIComponent).join(",")}`);
      out.push(...this.n.normalizeBlockchairTransactions(await this.json(url, ctx), nowSeconds(), resourceOf(url)));
    }
    return out;
  }

  async getAddressTransactions(address: string, options: AddressTransactionsOptions, ctx: ProviderCallContext) {
    const offset = Math.max(0, Number(options.cursor ?? 0) || 0);
    const limit = Math.min(100, Math.max(1, options.limit ?? 25));
    const raw = await this.json(
      this.url(`/dashboards/address/${encodeURIComponent(address)}`, { limit: String(limit), offset: String(offset) }),
      ctx,
    );
    const { info, txids } = this.n.normalizeBlockchairAddress(raw, address, "mainnet");
    let transactions = await this.fetchTxs(txids, ctx);
    if (options.includeMempool === false) transactions = transactions.filter((t) => t.status === "confirmed");
    const next = offset + txids.length;
    return {
      address,
      transactions,
      nextCursor: info.txCount !== null && next < info.txCount && txids.length > 0 ? String(next) : null,
      totalCount: info.txCount,
    };
  }

  async getTransaction(txid: string, ctx: ProviderCallContext) {
    const [tx] = await this.fetchTxs([txid], ctx);
    if (!tx) throw new ProviderError(this.id, "not_found", `transaction ${txid} not found`);
    return tx;
  }

  async healthCheck(ctx: ProviderCallContext) {
    const raw = (await this.json(this.url("/stats"), ctx)) as { data?: { best_block_height?: number } };
    const h = raw.data?.best_block_height;
    return { ok: typeof h === "number", chainTipHeight: h };
  }
}
