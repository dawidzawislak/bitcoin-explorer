import { z } from "zod";
import type { AddressInfo, BitcoinTransaction } from "@/domain/models";
import { toSats } from "@/domain/money";
import { ProviderError } from "../types";
import { normalizeAddressField, parseRaw, reportedProvenance } from "./common";

/**
 * Blockchair (https://blockchair.com/api/docs) dashboards API. Amounts are integer
 * satoshis; times are "YYYY-MM-DD HH:MM:SS" UTC strings; `block_id = -1` means mempool.
 */

const P = "blockchair" as const;

const context = z.object({ code: z.number(), state: z.number().optional(), error: z.string().nullish() });

export const blockchairAddressSchema = z.object({
  data: z.record(
    z.string(),
    z.object({
      address: z.object({
        balance: z.number(),
        received: z.number(),
        spent: z.number(),
        transaction_count: z.number(),
        first_seen_receiving: z.string().nullable(),
        last_seen_receiving: z.string().nullable(),
        first_seen_spending: z.string().nullable(),
        last_seen_spending: z.string().nullable(),
        unconfirmed_received: z.number().optional(),
        unconfirmed_spent: z.number().optional(),
      }),
      transactions: z.array(z.string()).default([]),
    }),
  ),
  context,
});

const ioRow = z.object({
  index: z.number(),
  transaction_hash: z.string(),
  recipient: z.string().nullable(),
  value: z.number(),
  type: z.string().optional(),
  is_spent: z.boolean().optional(),
  spending_transaction_hash: z.string().nullable().optional(),
  spending_index: z.number().nullable().optional(),
});

const txEntry = z.object({
  transaction: z.object({
    block_id: z.number(),
    hash: z.string(),
    time: z.string(),
    fee: z.number(),
    input_count: z.number(),
    output_count: z.number(),
    is_coinbase: z.boolean(),
  }),
  inputs: z.array(ioRow),
  outputs: z.array(ioRow),
});

export const blockchairTxsSchema = z.object({
  data: z.record(z.string(), txEntry.nullable()),
  context,
});

export function parseBlockchairTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value.replace(" ", "T") + "Z");
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function checkContext(ctx: z.infer<typeof context>, what: string) {
  if (ctx.code === 404) throw new ProviderError(P, "not_found", what);
  if (ctx.code === 402 || ctx.code === 429 || ctx.code === 430)
    throw new ProviderError(P, "rate_limited", `${what}: context code ${ctx.code}`, ctx.code);
  if (ctx.code !== 200) throw new ProviderError(P, "bad_response", `${what}: context code ${ctx.code} ${ctx.error ?? ""}`);
}

export function normalizeBlockchairAddress(raw: unknown, address: string, network: AddressInfo["network"]) {
  const r = parseRaw(P, blockchairAddressSchema, raw, "address dashboard");
  checkContext(r.context, "address dashboard");
  const entry = r.data[address] ?? Object.values(r.data)[0];
  if (!entry) throw new ProviderError(P, "not_found", "address not in response");
  const a = entry.address;
  const times = [a.first_seen_receiving, a.first_seen_spending].map(parseBlockchairTime).filter((x): x is number => x !== null);
  const lasts = [a.last_seen_receiving, a.last_seen_spending].map(parseBlockchairTime).filter((x): x is number => x !== null);
  const info: AddressInfo = {
    address,
    network,
    balanceSats: toSats(a.balance),
    totalReceivedSats: toSats(a.received),
    totalSentSats: toSats(a.spent),
    txCount: a.transaction_count,
    mempoolBalanceDeltaSats:
      a.unconfirmed_received !== undefined && a.unconfirmed_spent !== undefined
        ? toSats(a.unconfirmed_received) - toSats(a.unconfirmed_spent)
        : null,
    firstSeenAt: times.length ? Math.min(...times) : null,
    lastSeenAt: lasts.length ? Math.max(...lasts) : null,
  };
  return { info, txids: entry.transactions, tipHeight: r.context.state ?? null };
}

export function normalizeBlockchairTransactions(raw: unknown, fetchedAt: number, resource?: string): BitcoinTransaction[] {
  const r = parseRaw(P, blockchairTxsSchema, raw, "transaction dashboard");
  checkContext(r.context, "transaction dashboard");
  const tip = r.context.state ?? null;
  const out: BitcoinTransaction[] = [];
  for (const entry of Object.values(r.data)) {
    if (!entry) continue;
    const t = entry.transaction;
    const confirmed = t.block_id >= 0;
    out.push({
      txid: t.hash,
      status: confirmed ? "confirmed" : "mempool",
      timestamp: parseBlockchairTime(t.time),
      blockHeight: confirmed ? t.block_id : null,
      blockHash: null,
      confirmations: !confirmed ? 0 : tip !== null ? Math.max(1, tip - t.block_id + 1) : null,
      feeSats: toSats(t.fee),
      // Blockchair input rows describe the SPENT output: transaction_hash/index = outpoint.
      inputs: t.is_coinbase
        ? [{ index: 0, prevTxid: null, prevVout: null, address: null, valueSats: null, isCoinbase: true }]
        : entry.inputs.map((i, n) => ({
            index: i.spending_index ?? n,
            prevTxid: i.transaction_hash,
            prevVout: i.index,
            address: normalizeAddressField(i.recipient),
            valueSats: toSats(i.value),
            isCoinbase: false,
          })),
      outputs: entry.outputs.map((o) => ({
        index: o.index,
        address: normalizeAddressField(o.recipient),
        valueSats: toSats(o.value),
        scriptType: o.type ?? null,
        spentByTxid: o.is_spent === undefined ? undefined : (o.spending_transaction_hash ?? null),
      })),
      complete: (t.is_coinbase || entry.inputs.length === t.input_count) && entry.outputs.length === t.output_count,
      provider: P,
      provenance: reportedProvenance(P, resource, fetchedAt),
    });
  }
  return out;
}
