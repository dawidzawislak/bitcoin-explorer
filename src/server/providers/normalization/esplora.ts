import { z } from "zod";
import type { AddressInfo, AddressTransactionsPage, BitcoinTransaction, ProviderId } from "@/domain/models";
import { toSats } from "@/domain/money";
import { normalizeAddressField, parseRaw, reportedProvenance } from "./common";

/**
 * Blockstream Esplora REST API (https://github.com/Blockstream/esplora/blob/master/API.md).
 * Amounts are integer satoshis. Confirmations are derived from the chain tip height.
 */

const P = "esplora" as const;

const stats = z.object({
  funded_txo_count: z.number(),
  funded_txo_sum: z.number(),
  spent_txo_count: z.number(),
  spent_txo_sum: z.number(),
  tx_count: z.number(),
});

export const esploraAddressSchema = z.object({
  address: z.string(),
  chain_stats: stats,
  mempool_stats: stats,
});

const prevoutSchema = z.object({
  scriptpubkey_address: z.string().optional(),
  scriptpubkey_type: z.string().optional(),
  value: z.number(),
});

export const esploraTxSchema = z.object({
  txid: z.string(),
  vin: z.array(
    z.object({
      txid: z.string(),
      vout: z.number(),
      prevout: prevoutSchema.nullable().optional(),
      is_coinbase: z.boolean().optional(),
    }),
  ),
  vout: z.array(prevoutSchema),
  fee: z.number().optional(),
  status: z.object({
    confirmed: z.boolean(),
    block_height: z.number().optional(),
    block_hash: z.string().optional(),
    block_time: z.number().optional(),
  }),
});

export function normalizeEsploraAddress(raw: unknown, network: AddressInfo["network"], provider: ProviderId = P): AddressInfo {
  const a = parseRaw(provider, esploraAddressSchema, raw, "address");
  const c = a.chain_stats;
  const m = a.mempool_stats;
  return {
    address: normalizeAddressField(a.address) ?? a.address,
    network,
    balanceSats: toSats(c.funded_txo_sum) - toSats(c.spent_txo_sum),
    totalReceivedSats: toSats(c.funded_txo_sum),
    totalSentSats: toSats(c.spent_txo_sum),
    txCount: c.tx_count + m.tx_count,
    mempoolBalanceDeltaSats: toSats(m.funded_txo_sum) - toSats(m.spent_txo_sum),
    firstSeenAt: null,
    lastSeenAt: null,
  };
}

export function normalizeEsploraTx(
  raw: unknown,
  tipHeight: number | null,
  fetchedAt: number,
  resource?: string,
  provider: ProviderId = P,
): BitcoinTransaction {
  const t = parseRaw(provider, esploraTxSchema, raw, "transaction");
  const confirmed = t.status.confirmed;
  const height = confirmed ? (t.status.block_height ?? null) : null;
  return {
    txid: t.txid,
    status: confirmed ? "confirmed" : "mempool",
    timestamp: t.status.block_time ?? null,
    blockHeight: height,
    blockHash: t.status.block_hash ?? null,
    confirmations: !confirmed ? 0 : height !== null && tipHeight !== null ? Math.max(1, tipHeight - height + 1) : null,
    feeSats: t.fee === undefined ? null : toSats(t.fee),
    inputs: t.vin.map((v, index) => ({
      index,
      prevTxid: v.is_coinbase ? null : v.txid,
      prevVout: v.is_coinbase ? null : v.vout,
      address: normalizeAddressField(v.prevout?.scriptpubkey_address),
      valueSats: v.prevout ? toSats(v.prevout.value) : null,
      isCoinbase: v.is_coinbase ?? false,
    })),
    outputs: t.vout.map((o, index) => ({
      index,
      address: normalizeAddressField(o.scriptpubkey_address),
      valueSats: toSats(o.value),
      scriptType: o.scriptpubkey_type ?? null,
    })),
    complete: true,
    provider,
    provenance: reportedProvenance(provider, resource, fetchedAt),
  };
}

/** Esplora pages confirmed history in chunks of 25 (first call also returns up to 50 mempool txs). */
export const ESPLORA_CHAIN_PAGE_SIZE = 25;

export function normalizeEsploraAddressTxs(
  raw: unknown,
  address: string,
  tipHeight: number | null,
  includeMempool: boolean,
  fetchedAt: number,
  resource?: string,
  provider: ProviderId = P,
): AddressTransactionsPage {
  const arr = parseRaw(provider, z.array(z.unknown()), raw, "address txs");
  const all = arr.map((t) => normalizeEsploraTx(t, tipHeight, fetchedAt, resource, provider));
  const confirmed = all.filter((t) => t.status === "confirmed");
  const transactions = includeMempool ? all : confirmed;
  const last = confirmed.at(-1);
  return {
    address,
    transactions,
    nextCursor: confirmed.length >= ESPLORA_CHAIN_PAGE_SIZE && last ? last.txid : null,
    totalCount: null,
  };
}
