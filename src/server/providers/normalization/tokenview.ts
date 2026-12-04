import { z } from "zod";
import type { AddressInfo, AddressTransactionsPage, BitcoinTransaction, TxInput, TxOutput } from "@/domain/models";
import { btcToSats } from "@/domain/money";
import { ProviderError } from "../types";
import { normalizeAddressField, parseRaw, reportedProvenance } from "./common";

/**
 * Tokenview (https://services.tokenview.io/docs/api/) — amounts are BTC decimal strings,
 * time is unix seconds, envelope `{ code: 1 (success), msg, data }`.
 */

const P = "tokenview" as const;

const btcString = z.union([z.string(), z.number()]);

export const tokenviewEnvelope = z.object({ code: z.number(), msg: z.string().optional(), data: z.unknown() });

export const tokenviewTxSchema = z.object({
  txid: z.string(),
  block_no: z.number().nullish(),
  height: z.number().nullish(),
  blockHash: z.string().nullish(),
  time: z.number().nullish(),
  fee: btcString.nullish(),
  confirmations: z.number().nullish(),
  inputs: z
    .array(
      z.object({
        input_no: z.number(),
        address: z.string().nullish(),
        value: btcString.nullish(),
        received_from: z.object({ output_no: z.number(), txid: z.string() }).nullish(),
      }),
    )
    .default([]),
  outputs: z.array(z.object({ output_no: z.number(), address: z.string().nullish(), value: btcString })).default([]),
  inputCnt: z.number().nullish(),
  outputCnt: z.number().nullish(),
});
export type TokenviewRawTx = z.infer<typeof tokenviewTxSchema>;

export const tokenviewAddressSchema = z.object({
  hash: z.string(),
  txCount: z.number().nullish(),
  spend: btcString.nullish(),
  receive: btcString.nullish(),
  txs: z.array(tokenviewTxSchema).default([]),
});

/** Unwraps the `{code,msg,data}` envelope. */
export function unwrapTokenview(raw: unknown, what: string): unknown {
  const env = parseRaw(P, tokenviewEnvelope, raw, `${what} envelope`);
  if (env.code !== 1) {
    // Tokenview reports "no data" as a non-1 code with null/empty data.
    if (env.data === null || env.data === undefined || (Array.isArray(env.data) && env.data.length === 0)) {
      throw new ProviderError(P, "not_found", `${what}: code ${env.code} ${env.msg ?? ""}`.trim());
    }
    throw new ProviderError(P, "bad_response", `${what}: code ${env.code} ${env.msg ?? ""}`.trim());
  }
  return env.data;
}

export function normalizeTokenviewTx(rawTx: unknown, fetchedAt: number, resource?: string): BitcoinTransaction {
  const t = parseRaw(P, tokenviewTxSchema, rawTx, "transaction");
  const blockHeight = t.block_no ?? t.height ?? null;
  const confirmations = t.confirmations ?? null;
  const confirmed = blockHeight !== null && blockHeight > 0 && (confirmations ?? 1) > 0;

  const inputs: TxInput[] = t.inputs.map((i) => {
    const isCoinbase = !i.received_from && (!i.address || i.address.toLowerCase() === "coinbase");
    return {
      index: i.input_no,
      prevTxid: i.received_from?.txid ?? null,
      prevVout: i.received_from?.output_no ?? null,
      address: isCoinbase ? null : normalizeAddressField(i.address),
      valueSats: i.value === null || i.value === undefined ? null : btcToSats(i.value),
      isCoinbase,
    };
  });
  const outputs: TxOutput[] = t.outputs.map((o) => ({
    index: o.output_no,
    address: normalizeAddressField(o.address),
    valueSats: btcToSats(o.value),
    scriptType: null,
  }));
  const complete =
    (t.inputCnt === null || t.inputCnt === undefined || t.inputCnt === inputs.length) &&
    (t.outputCnt === null || t.outputCnt === undefined || t.outputCnt === outputs.length);

  return {
    txid: t.txid,
    status: confirmed ? "confirmed" : "mempool",
    timestamp: t.time ?? null,
    blockHeight: confirmed ? blockHeight : null,
    blockHash: t.blockHash ?? null,
    confirmations: confirmed ? confirmations : 0,
    feeSats: t.fee === null || t.fee === undefined ? null : btcToSats(t.fee),
    inputs,
    outputs,
    complete,
    provider: P,
    provenance: reportedProvenance(P, resource, fetchedAt),
  };
}

function firstAddressObject(data: unknown) {
  const arr = Array.isArray(data) ? data : [data];
  if (arr.length === 0) throw new ProviderError(P, "not_found", "address has no data");
  return parseRaw(P, tokenviewAddressSchema, arr[0], "address");
}

/**
 * Address info from the address tx-list endpoint (page 1). Tokenview reports `spend` as a
 * negative BTC string and `receive` as positive; balance = receive + spend.
 */
export function normalizeTokenviewAddressInfo(data: unknown, network: AddressInfo["network"]): AddressInfo {
  const a = firstAddressObject(data);
  const received = a.receive != null ? btcToSats(a.receive) : null;
  const spentSigned = a.spend != null ? btcToSats(a.spend) : null;
  const sent = spentSigned === null ? null : spentSigned < 0n ? -spentSigned : spentSigned;
  const times = a.txs.map((t) => t.time).filter((x): x is number => typeof x === "number");
  return {
    address: normalizeAddressField(a.hash) ?? a.hash,
    network,
    balanceSats: received !== null && sent !== null ? received - sent : null,
    totalReceivedSats: received,
    totalSentSats: sent,
    txCount: a.txCount ?? null,
    mempoolBalanceDeltaSats: null,
    firstSeenAt: null,
    lastSeenAt: times.length ? Math.max(...times) : null,
  };
}

export const TOKENVIEW_MAX_PAGE = 50;
export const TOKENVIEW_MAX_PAGE_SIZE = 50;

export function normalizeTokenviewAddressTxs(
  data: unknown,
  address: string,
  page: number,
  pageSize: number,
  fetchedAt: number,
  resource?: string,
): AddressTransactionsPage {
  const a = firstAddressObject(data);
  const transactions = a.txs.map((t) => normalizeTokenviewTx(t, fetchedAt, resource));
  const total = a.txCount ?? null;
  const hasMore = total !== null ? page * pageSize < total : transactions.length === pageSize;
  return {
    address,
    transactions,
    nextCursor: hasMore && page < TOKENVIEW_MAX_PAGE ? String(page + 1) : null,
    totalCount: total,
  };
}
