import { z } from "zod";
import type {
  AddressCluster,
  AddressInfo,
  AddressLabel,
  BitcoinTransaction,
  ClusterAddressesPage,
  ClusterAssignment,
  EntityCategory,
} from "@/domain/models";
import { clusterKey } from "@/domain/models";
import { btcToSats } from "@/domain/money";
import { ProviderError } from "../types";
import { normalizeAddressField, parseRaw, reportedProvenance } from "./common";

/**
 * WalletExplorer (https://www.walletexplorer.com/api) — wallet clusters built with the
 * common-input-ownership heuristic. Amounts are BTC JSON numbers (possibly in
 * scientific notation). Responses use `found: false` / `error` for misses.
 *
 * WalletExplorer clusters are PROVIDER-REPORTED HEURISTICS, and its labels are
 * provider assertions — neither is a verified identity.
 */

const P = "walletexplorer" as const;
export const WALLETEXPLORER_HEURISTIC = "common-input-ownership (WalletExplorer)";
/** Default confidence assigned to WalletExplorer clustering. Tunable; not a probability. */
export const WALLETEXPLORER_CLUSTER_CONFIDENCE = 0.7;
export const WALLETEXPLORER_LABEL_CONFIDENCE = 0.6;

const errorShape = z.object({ found: z.boolean().optional(), error: z.string().optional() });

export const weAddressLookupSchema = z.object({
  found: z.boolean(),
  label: z.string().optional(),
  wallet_id: z.string().optional(),
  updated_to_block: z.number().optional(),
});

export const weWalletAddressesSchema = z.object({
  found: z.boolean(),
  label: z.string().optional(),
  wallet_id: z.string().optional(),
  addresses_count: z.number().optional(),
  addresses: z
    .array(
      z.object({
        address: z.string(),
        balance: z.number().optional(),
        incoming_txs: z.number().optional(),
        last_used_in_block: z.number().optional(),
      }),
    )
    .default([]),
});

function checkError(raw: unknown, what: string): void {
  const e = errorShape.safeParse(raw);
  if (e.success && e.data.error) throw new ProviderError(P, "bad_response", `${what}: ${e.data.error}`);
}

/** Keyword categorisation of provider labels. Heuristic — feeds `AddressLabel.category` only. */
const CATEGORY_RULES: Array<[RegExp, EntityCategory]> = [
  [/mixer|tumbler|fog|blender|helix|wasabi|coinjoin|chipmixer|bitmix/i, "mixer"],
  [/pool|mining|antpool|f2pool|slush|viabtc|btc\.com|poolin|eligius|ghash|bitfury/i, "mining_pool"],
  [/dice|casino|bet|gamble|poker|satoshidice|primedice|lottery|seals/i, "gambling"],
  [/market|silkroad|silk road|agora|alphabay|evolution|hydra|nucleus|abraxas/i, "marketplace"],
  [
    /exchange|bitstamp|kraken|binance|bitfinex|btc-e|huobi|okex|okcoin|poloniex|bittrex|coinbase|gemini|bitmex|cex\.io|localbitcoins|mtgox|mt\.gox|bitpanda|luno|bithumb|upbit|kucoin|bitflyer|bitbay|cryptsy|hitbtc|yobit|exmo|bter|btcc|anxpro|vircurex/i,
    "exchange",
  ],
  [/wallet|faucet|payment|bitpay|coinpayments|xapo|blockchain\.info|service|escrow|gateway|shop/i, "service"],
  // WalletExplorer's named wallets are overwhelmingly exchanges; a bare domain name is a weak hint.
  [/\.(com|net|io|org|eu|co|ag)$/i, "exchange"],
];

export function categorizeLabel(label: string): EntityCategory {
  for (const [re, cat] of CATEGORY_RULES) if (re.test(label)) return cat;
  return "other";
}

/**
 * WalletExplorer names unlabelled wallets by their hex id; such "labels" are not entity names.
 */
export function isMeaningfulLabel(label: string | undefined, walletId: string | undefined): label is string {
  if (!label) return false;
  if (walletId && label.includes(walletId)) return false;
  return !/^[0-9a-f]{16}$/i.test(label);
}

export function makeWalletExplorerCluster(
  walletId: string,
  label: string | undefined,
  fetchedAt: number,
  resource: string | undefined,
  addressCount: number | null,
): AddressCluster {
  return {
    id: clusterKey(P, walletId),
    provider: P,
    externalClusterId: walletId,
    label: isMeaningfulLabel(label, walletId) ? label : null,
    confidence: WALLETEXPLORER_CLUSTER_CONFIDENCE,
    origin: "provider-reported",
    heuristic: WALLETEXPLORER_HEURISTIC,
    addressCount,
    provenance: { ...reportedProvenance(P, resource, fetchedAt), heuristic: WALLETEXPLORER_HEURISTIC },
  };
}

export function normalizeWalletExplorerLookup(
  raw: unknown,
  address: string,
  fetchedAt: number,
  resource?: string,
): ClusterAssignment | null {
  checkError(raw, "address-lookup");
  const r = parseRaw(P, weAddressLookupSchema, raw, "address-lookup");
  if (!r.found || !r.wallet_id) return null;
  const cluster = makeWalletExplorerCluster(r.wallet_id, r.label, fetchedAt, resource, null);
  return { address, cluster, provenance: cluster.provenance };
}

export function normalizeWalletExplorerLabels(raw: unknown, fetchedAt: number, resource?: string): AddressLabel[] {
  checkError(raw, "address-lookup");
  const r = parseRaw(P, weAddressLookupSchema, raw, "address-lookup");
  if (!r.found || !isMeaningfulLabel(r.label, r.wallet_id)) return [];
  return [
    {
      name: r.label,
      category: categorizeLabel(r.label),
      source: P,
      confidence: WALLETEXPLORER_LABEL_CONFIDENCE,
      verifiedAt: null,
      provenance: reportedProvenance(P, resource, fetchedAt),
    },
  ];
}

export function normalizeWalletExplorerWalletAddresses(
  raw: unknown,
  from: number,
  fetchedAt: number,
  resource?: string,
): ClusterAddressesPage | null {
  checkError(raw, "wallet-addresses");
  const r = parseRaw(P, weWalletAddressesSchema, raw, "wallet-addresses");
  if (!r.found || !r.wallet_id) return null;
  const total = r.addresses_count ?? null;
  const cluster = makeWalletExplorerCluster(r.wallet_id, r.label, fetchedAt, resource, total);
  const addresses = r.addresses.flatMap((a) => {
    const addr = normalizeAddressField(a.address);
    if (!addr) return [];
    return [
      {
        address: addr,
        balanceSats: a.balance === undefined ? null : btcToSats(a.balance),
        incomingTxCount: a.incoming_txs ?? null,
        lastUsedInBlock: a.last_used_in_block ?? null,
      },
    ];
  });
  const next = from + r.addresses.length;
  return {
    cluster,
    addresses,
    total,
    nextOffset: total !== null && next < total && r.addresses.length > 0 ? next : null,
  };
}

// ---------------------------------------------------------------------------
// Chain data (fallback use). WalletExplorer indexes confirmed blocks only and lags the
// tip; it reports no input outpoints and no fee, so those are derived or left null.
// ---------------------------------------------------------------------------

export const weAddressTxsSchema = z.object({
  found: z.boolean(),
  address: z.string().optional(),
  txs_count: z.number().optional(),
  txs: z
    .array(
      z.object({
        txid: z.string(),
        amount_sent: z.number().optional(),
        amount_received: z.number().optional(),
        block_height: z.number().optional(),
        time: z.number().optional(),
        balance: z.number().optional(),
        used_as_input: z.boolean().optional(),
        used_as_output: z.boolean().optional(),
      }),
    )
    .default([]),
  updated_to_block: z.number().optional(),
});

const weIo = z.object({
  address: z.string().optional(),
  amount: z.number(),
  is_standard: z.boolean().optional(),
  next_tx: z.string().optional(),
});

export const weTxSchema = z.object({
  found: z.boolean(),
  txid: z.string().optional(),
  block_height: z.number().optional(),
  time: z.number().optional(),
  is_coinbase: z.boolean().optional(),
  in: z.array(weIo).default([]),
  out: z.array(weIo).default([]),
  updated_to_block: z.number().optional(),
});

/**
 * Address stats from `/address?from=0&count=1`: balance after the newest indexed transaction,
 * tx count and last activity. Lifetime totals are not available (would need the full history).
 */
export function normalizeWalletExplorerAddressInfo(raw: unknown, address: string, network: AddressInfo["network"]): AddressInfo {
  checkError(raw, "address");
  const r = parseRaw(P, weAddressTxsSchema, raw, "address");
  if (!r.found) throw new ProviderError(P, "not_found", "address not indexed by WalletExplorer");
  const newest = r.txs[0];
  return {
    address,
    network,
    balanceSats: newest?.balance !== undefined ? btcToSats(newest.balance) : r.txs_count === 0 ? 0n : null,
    totalReceivedSats: null,
    totalSentSats: null,
    txCount: r.txs_count ?? null,
    mempoolBalanceDeltaSats: null,
    firstSeenAt: null,
    lastSeenAt: newest?.time ?? null,
  };
}

/**
 * Full transaction from `/tx`. Inputs carry address + amount only (no outpoint), so
 * prevTxid/prevVout are null. Fee = Σin − Σout when every input has a standard address.
 * Confirmations are counted against WalletExplorer's indexed height, i.e. a LOWER BOUND.
 */
export function normalizeWalletExplorerTx(raw: unknown, fetchedAt: number, resource?: string): BitcoinTransaction {
  checkError(raw, "tx");
  const t = parseRaw(P, weTxSchema, raw, "tx");
  if (!t.found || !t.txid) throw new ProviderError(P, "not_found", "transaction not indexed by WalletExplorer");
  const coinbase = t.is_coinbase === true;
  const inputs = coinbase
    ? [{ index: 0, prevTxid: null, prevVout: null, address: null, valueSats: null, isCoinbase: true }]
    : t.in.map((i, index) => ({
        index,
        prevTxid: null,
        prevVout: null,
        address: i.is_standard === false ? null : normalizeAddressField(i.address),
        valueSats: btcToSats(i.amount),
        isCoinbase: false,
      }));
  const outputs = t.out.map((o, index) => ({
    index,
    address: o.is_standard === false ? null : normalizeAddressField(o.address),
    valueSats: btcToSats(o.amount),
    scriptType: null,
    // Present = spent by that tx; absent = unknown (not asserted unspent).
    ...(o.next_tx ? { spentByTxid: o.next_tx } : {}),
  }));
  const totalIn = inputs.reduce((s, i) => s + (i.valueSats ?? 0n), 0n);
  const totalOut = outputs.reduce((s, o) => s + o.valueSats, 0n);
  const fee = coinbase ? 0n : totalIn >= totalOut ? totalIn - totalOut : null;
  const height = t.block_height ?? null;
  return {
    txid: t.txid,
    status: "confirmed",
    timestamp: t.time ?? null,
    blockHeight: height,
    blockHash: null,
    confirmations: height !== null && t.updated_to_block !== undefined ? Math.max(1, t.updated_to_block - height + 1) : null,
    feeSats: fee,
    inputs,
    outputs,
    complete: true,
    provider: P,
    provenance: { ...reportedProvenance(P, resource, fetchedAt), ...(t.updated_to_block !== undefined ? { indexedToBlock: t.updated_to_block } : {}) },
  };
}

/** Page of txids from `/address` (WalletExplorer only returns summaries here). */
export function walletExplorerAddressTxids(raw: unknown): { txids: string[]; total: number | null; indexedToBlock: number | null } {
  checkError(raw, "address");
  const r = parseRaw(P, weAddressTxsSchema, raw, "address");
  if (!r.found) throw new ProviderError(P, "not_found", "address not indexed by WalletExplorer");
  return { txids: r.txs.map((t) => t.txid), total: r.txs_count ?? null, indexedToBlock: r.updated_to_block ?? null };
}

// ---------------------------------------------------------------------------
// Batch lookup: `/addresses-lookup?addresses=a,b,c` → only addresses that belong to a wallet
// are listed; absent addresses have no WalletExplorer wallet (or are invalid).
// ---------------------------------------------------------------------------

export const weBatchLookupSchema = z.object({
  found: z.boolean().optional(),
  existing_addresses_to_wallet_id: z.record(z.string(), z.object({ label: z.string().optional(), wallet_id: z.string() })).default({}),
  updated_to_block: z.number().optional(),
});

export interface AttributionResult {
  walletCluster: ClusterAssignment | null;
  addressLabels: AddressLabel[];
}

export function normalizeWalletExplorerBatch(
  raw: unknown,
  addresses: readonly string[],
  fetchedAt: number,
  resource?: string,
): Map<string, AttributionResult> {
  checkError(raw, "addresses-lookup");
  const r = parseRaw(P, weBatchLookupSchema, raw, "addresses-lookup");
  const out = new Map<string, AttributionResult>();
  for (const address of addresses) {
    const hit = r.existing_addresses_to_wallet_id[address];
    // Re-use the single-lookup normalisers so batch and single results are identical.
    const single = hit ? { found: true, label: hit.label, wallet_id: hit.wallet_id, updated_to_block: r.updated_to_block } : { found: false, updated_to_block: r.updated_to_block };
    out.set(address, {
      walletCluster: normalizeWalletExplorerLookup(single, address, fetchedAt, resource),
      addressLabels: normalizeWalletExplorerLabels(single, fetchedAt, resource),
    });
  }
  return out;
}
