import type {
  AddressInfo,
  AddressLabel,
  AddressTransactionsOptions,
  AddressTransactionsPage,
  BitcoinTransaction,
  ClusterAddressesPage,
  ClusterAssignment,
} from "@/domain/models";
import { validateBitcoinAddress } from "@/domain/address";
import { sleep } from "@/server/infra/rate-limiter";
import { makeWalletExplorerCluster, WALLETEXPLORER_LABEL_CONFIDENCE } from "../normalization/walletexplorer";
import { nowSeconds } from "../normalization/common";
import {
  type BitcoinDataProvider,
  capabilities,
  type ClusterAddressesOptions,
  type ProviderCallContext,
  ProviderError,
  type ProviderErrorKind,
} from "../types";
import { deriveTxid, FIXTURE_CLUSTERS, FIXTURE_TIP_HEIGHT, FIXTURE_TXS } from "./fixtures";

export interface MockProviderOptions {
  /** Artificial latency per call (ms). */
  latencyMs?: number;
  /** Make every call fail with this error kind (for fallback/circuit tests). */
  failWith?: ProviderErrorKind | null;
}

/** Builds normalised transactions from the fixture definitions (exact satoshi arithmetic). */
export function buildFixtureTransactions(fetchedAt = nowSeconds()): BitcoinTransaction[] {
  const byseed = new Map<string, BitcoinTransaction>();
  for (const f of FIXTURE_TXS) {
    const txid = deriveTxid(f.seed);
    const inputs = f.inputs.map((inp, index) => {
      if (inp === "coinbase") {
        return { index, prevTxid: null, prevVout: null, address: null, valueSats: null, isCoinbase: true };
      }
      const prev = byseed.get(inp.from);
      if (!prev) throw new Error(`fixture ${f.seed} spends unknown tx ${inp.from}`);
      const out = prev.outputs[inp.vout];
      return { index, prevTxid: prev.txid, prevVout: inp.vout, address: out.address, valueSats: out.valueSats, isCoinbase: false };
    });
    const outputs = f.outputs.map((o, index) => ({
      index,
      address: o.address,
      valueSats: o.sats,
      scriptType: o.address === null ? "op_return" : (validateBitcoinAddress(o.address) as { type?: string }).type ?? null,
    }));
    const isCoinbase = inputs.some((i) => i.isCoinbase);
    const totalIn = inputs.reduce((s, i) => s + (i.valueSats ?? 0n), 0n);
    const totalOut = outputs.reduce((s, o) => s + o.valueSats, 0n);
    const confirmed = f.height !== null;
    const tx: BitcoinTransaction = {
      txid,
      status: confirmed ? "confirmed" : "mempool",
      timestamp: f.time,
      blockHeight: f.height,
      blockHash: confirmed ? deriveTxid(`block-${f.height}`) : null,
      confirmations: confirmed ? FIXTURE_TIP_HEIGHT - f.height! + 1 : 0,
      feeSats: isCoinbase ? 0n : totalIn - totalOut,
      inputs,
      outputs,
      complete: true,
      provider: "mock",
      provenance: { provider: "mock", kind: "reported", fetchedAt, cached: false, resource: `fixture:${f.seed}` },
    };
    byseed.set(f.seed, tx);
  }
  // Mark spentByTxid on outputs.
  const all = [...byseed.values()];
  for (const tx of all) {
    for (const i of tx.inputs) {
      if (!i.prevTxid) continue;
      const prev = all.find((t) => t.txid === i.prevTxid);
      if (prev) prev.outputs[i.prevVout!].spentByTxid = tx.txid;
    }
  }
  for (const tx of all) for (const o of tx.outputs) if (o.spentByTxid === undefined) o.spentByTxid = null;
  return all;
}

/**
 * Mock provider serving the fixture dataset. Implements every capability so the UI and
 * graph algorithms can be developed offline. Cluster/label data mimics WalletExplorer
 * semantics (provider-reported heuristic clusters, unverified labels).
 */
export class MockProvider implements BitcoinDataProvider {
  readonly id = "mock" as const;
  readonly displayName = "Mock (fixtures)";
  readonly capabilities = capabilities([
    "addressInfo",
    "addressTransactions",
    "transaction",
    "walletCluster",
    "clusterAddresses",
    "addressLabels",
  ]);
  private readonly txs: BitcoinTransaction[];

  constructor(private readonly options: MockProviderOptions = {}) {
    this.txs = buildFixtureTransactions();
  }

  setFailure(kind: ProviderErrorKind | null) {
    this.options.failWith = kind;
  }

  private async simulate(ctx: ProviderCallContext) {
    if (this.options.latencyMs) await sleep(this.options.latencyMs, ctx.signal);
    if (this.options.failWith) throw new ProviderError(this.id, this.options.failWith, "simulated failure");
  }

  private fresh<T extends BitcoinTransaction>(tx: T): T {
    return structuredClone({ ...tx, provenance: { ...tx.provenance, fetchedAt: nowSeconds() } });
  }

  private txsFor(address: string) {
    return this.txs.filter((t) => t.inputs.some((i) => i.address === address) || t.outputs.some((o) => o.address === address));
  }

  async getAddressInfo(address: string, ctx: ProviderCallContext): Promise<AddressInfo> {
    await this.simulate(ctx);
    const related = this.txsFor(address);
    let received = 0n;
    let sent = 0n;
    let mempoolDelta = 0n;
    for (const t of related) {
      let delta = 0n;
      for (const o of t.outputs) if (o.address === address) delta += o.valueSats;
      for (const i of t.inputs) if (i.address === address) delta -= i.valueSats ?? 0n;
      if (t.status === "mempool") {
        mempoolDelta += delta;
        continue;
      }
      for (const o of t.outputs) if (o.address === address) received += o.valueSats;
      for (const i of t.inputs) if (i.address === address) sent += i.valueSats ?? 0n;
    }
    const times = related.map((t) => t.timestamp).filter((x): x is number => x !== null);
    return {
      address,
      network: "mainnet",
      balanceSats: received - sent,
      totalReceivedSats: received,
      totalSentSats: sent,
      txCount: related.length,
      mempoolBalanceDeltaSats: mempoolDelta,
      firstSeenAt: times.length ? Math.min(...times) : null,
      lastSeenAt: times.length ? Math.max(...times) : null,
    };
  }

  async getAddressTransactions(
    address: string,
    options: AddressTransactionsOptions,
    ctx: ProviderCallContext,
  ): Promise<AddressTransactionsPage> {
    await this.simulate(ctx);
    let list = this.txsFor(address).sort((a, b) => (b.timestamp ?? Infinity) - (a.timestamp ?? Infinity));
    if (options.includeMempool === false) list = list.filter((t) => t.status === "confirmed");
    const offset = Number(options.cursor ?? 0) || 0;
    const limit = options.limit ?? 25;
    const page = list.slice(offset, offset + limit);
    return {
      address,
      transactions: page.map((t) => this.fresh(t)),
      nextCursor: offset + limit < list.length ? String(offset + limit) : null,
      totalCount: list.length,
    };
  }

  async getTransaction(txid: string, ctx: ProviderCallContext): Promise<BitcoinTransaction> {
    await this.simulate(ctx);
    const tx = this.txs.find((t) => t.txid === txid);
    if (!tx) throw new ProviderError(this.id, "not_found", `tx ${txid} not in fixtures`);
    return this.fresh(tx);
  }

  async getWalletCluster(address: string, ctx: ProviderCallContext): Promise<ClusterAssignment | null> {
    await this.simulate(ctx);
    return this.clusterFor(address);
  }

  private clusterFor(address: string): ClusterAssignment | null {
    const c = FIXTURE_CLUSTERS.find((x) => x.addresses.includes(address));
    if (!c) return null;
    const base = makeWalletExplorerCluster(c.walletId, c.label ?? undefined, nowSeconds(), "fixture:cluster", c.addresses.length);
    const heuristic = "common-input-ownership (fixture)";
    const cluster = {
      ...base,
      id: `mock:${c.walletId}`,
      provider: "mock" as const,
      heuristic,
      provenance: { ...base.provenance, provider: "mock" as const, heuristic },
    };
    return { address, cluster, provenance: cluster.provenance };
  }

  async getClusterAddresses(clusterId: string, options: ClusterAddressesOptions, ctx: ProviderCallContext): Promise<ClusterAddressesPage | null> {
    await this.simulate(ctx);
    const c = FIXTURE_CLUSTERS.find((x) => x.walletId === clusterId);
    if (!c) return null;
    const assignment = await this.getWalletCluster(c.addresses[0], ctx);
    const offset = options.offset ?? 0;
    const limit = options.limit ?? 100;
    const infos = await Promise.all(c.addresses.slice(offset, offset + limit).map((a) => this.getAddressInfo(a, ctx)));
    return {
      cluster: assignment!.cluster,
      addresses: infos.map((i) => ({
        address: i.address,
        balanceSats: i.balanceSats,
        incomingTxCount: this.txsFor(i.address).filter((t) => t.outputs.some((o) => o.address === i.address)).length,
        lastUsedInBlock: Math.max(0, ...this.txsFor(i.address).map((t) => t.blockHeight ?? 0)) || null,
      })),
      total: c.addresses.length,
      nextOffset: offset + limit < c.addresses.length ? offset + limit : null,
    };
  }

  async getAddressLabels(address: string, ctx: ProviderCallContext): Promise<AddressLabel[]> {
    await this.simulate(ctx);
    return this.labelsFor(address);
  }

  private labelsFor(address: string): AddressLabel[] {
    const c = FIXTURE_CLUSTERS.find((x) => x.addresses.includes(address));
    if (!c?.label || !c.category) return [];
    return [
      {
        name: c.label,
        category: c.category,
        source: "mock",
        confidence: WALLETEXPLORER_LABEL_CONFIDENCE,
        verifiedAt: null,
        provenance: { provider: "mock", kind: "reported", fetchedAt: nowSeconds(), cached: false, resource: "fixture:label" },
      },
    ];
  }

  async getAttributionBatch(addresses: string[], ctx: ProviderCallContext) {
    await this.simulate(ctx); // one round-trip for the whole batch, like the real API
    const out = new Map<string, { walletCluster: ClusterAssignment | null; addressLabels: AddressLabel[] }>();
    for (const a of addresses) out.set(a, { walletCluster: this.clusterFor(a), addressLabels: this.labelsFor(a) });
    return out;
  }

  async healthCheck(ctx: ProviderCallContext) {
    await this.simulate(ctx);
    return { ok: true, chainTipHeight: FIXTURE_TIP_HEIGHT, detail: "fixture dataset" };
  }
}
