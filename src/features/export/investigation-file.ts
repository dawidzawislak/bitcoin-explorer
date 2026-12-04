/**
 * Self-contained investigation file (JSON). Used for export/import and as the payload of
 * server-side snapshots. Satoshi amounts are decimal strings; every object keeps its
 * provenance, so a restored investigation shows where and when each fact was obtained.
 */
import { z } from "zod";
import { validateBitcoinAddress } from "@/domain/address";
import type { WireAddressDetails, WireTransaction } from "@/lib/api-client";
import type { ColorMode, ExplorationRecord, InvestigationState, TraceRun, ViewMode } from "@/features/investigation/store";

export const INVESTIGATION_FORMAT = "bitcoin-flow-explorer/investigation";
export const INVESTIGATION_VERSION = 1;

export interface InvestigationFileV1 {
  format: typeof INVESTIGATION_FORMAT;
  version: 1;
  exportedAt: string;
  notes: string[];
  graph: {
    addresses: string[];
    txids: string[];
    positions: Record<string, { x: number; y: number }>;
    viewMode: ViewMode;
    colorMode: ColorMode;
    hiddenClusters: string[];
    hiddenCategories: string[];
  };
  addresses: Record<string, WireAddressDetails>;
  transactions: Record<string, WireTransaction>;
  traces: { jobId: string; summary: string; direction: TraceRun["direction"]; result: NonNullable<TraceRun["result"]> }[];
  explorations: ExplorationRecord[];
}

export const FILE_NOTES = [
  "Amounts are integer satoshis encoded as decimal strings.",
  "Every address, transaction, cluster and label carries provenance (provider, fetch time, cache, fallback).",
  "Clusters and provider labels are heuristics, not verified identities, unless a label has verifiedAt set by an investigator.",
  "Trace path estimates (method 'proportional (haircut)') are analytical heuristics, not blockchain facts.",
];

type ExportableState = Pick<
  InvestigationState,
  "addresses" | "graphAddresses" | "transactions" | "positions" | "viewMode" | "colorMode" | "hiddenClusters" | "hiddenCategories" | "traces" | "explorations"
>;

export function toInvestigationFile(s: ExportableState, now = new Date()): InvestigationFileV1 {
  return {
    format: INVESTIGATION_FORMAT,
    version: INVESTIGATION_VERSION,
    exportedAt: now.toISOString(),
    notes: FILE_NOTES,
    graph: {
      addresses: [...s.graphAddresses],
      txids: Object.keys(s.transactions),
      positions: { ...s.positions },
      viewMode: s.viewMode,
      colorMode: s.colorMode,
      hiddenClusters: [...s.hiddenClusters],
      hiddenCategories: [...s.hiddenCategories],
    },
    // Only details for addresses on the graph (the store may cache more).
    addresses: Object.fromEntries(s.graphAddresses.filter((a) => s.addresses[a]).map((a) => [a, s.addresses[a]])),
    transactions: { ...s.transactions },
    traces: s.traces.filter((t) => t.result).map((t) => ({ jobId: t.jobId, summary: t.summary, direction: t.direction, result: t.result! })),
    explorations: [...s.explorations],
  };
}

// ---------------------------------------------------------------------------
// Import validation (files are untrusted input)
// ---------------------------------------------------------------------------

const sats = z.string().regex(/^-?\d{1,19}$/, "satoshi amount must be an integer string");
const txid = z.string().regex(/^[0-9a-f]{64}$/i, "invalid txid");
const address = z.string().refine((a) => validateBitcoinAddress(a).valid, "invalid Bitcoin address");
const provenance = z.looseObject({ provider: z.string(), kind: z.string(), fetchedAt: z.number() });

const txSchema = z.looseObject({
  txid,
  status: z.enum(["confirmed", "mempool"]),
  timestamp: z.number().nullable(),
  blockHeight: z.number().nullable(),
  confirmations: z.number().nullable(),
  feeSats: sats.nullable(),
  inputs: z.array(z.looseObject({ index: z.number(), address: address.nullable(), valueSats: sats.nullable(), isCoinbase: z.boolean() })),
  outputs: z.array(z.looseObject({ index: z.number(), address: address.nullable(), valueSats: sats })),
  complete: z.boolean(),
  provenance,
});

const labelSchema = z.looseObject({ name: z.string().max(200), category: z.string(), source: z.string(), confidence: z.number(), verifiedAt: z.number().nullable(), provenance });

const detailsSchema = z.looseObject({
  node: z.looseObject({ address, balanceSats: sats.nullable() }),
  info: z.looseObject({ provenance }).nullable(),
  clusters: z.array(z.looseObject({ cluster: z.looseObject({ id: z.string(), origin: z.string(), provenance }) })),
  labels: z.array(labelSchema),
  gaps: z.array(z.unknown()),
});

export const investigationFileSchema = z.object({
  format: z.literal(INVESTIGATION_FORMAT),
  version: z.literal(INVESTIGATION_VERSION),
  exportedAt: z.string(),
  notes: z.array(z.string()).default([]),
  graph: z.object({
    addresses: z.array(address).max(20_000),
    txids: z.array(txid).max(50_000),
    positions: z.record(z.string(), z.object({ x: z.number().finite(), y: z.number().finite() })),
    viewMode: z.enum(["bipartite", "address"]),
    colorMode: z.enum(["provider", "local", "none"]).default("provider"),
    hiddenClusters: z.array(z.string()).default([]),
    hiddenCategories: z.array(z.string()).default([]),
  }),
  addresses: z.record(z.string(), detailsSchema),
  transactions: z.record(z.string(), txSchema),
  traces: z.array(z.looseObject({ jobId: z.string(), summary: z.string(), direction: z.enum(["incoming", "outgoing", "both"]), result: z.looseObject({ paths: z.array(z.unknown()), addresses: z.array(z.unknown()), transactions: z.array(txSchema) }) })).default([]),
  explorations: z.array(z.unknown()).default([]),
});

export class InvestigationFileError extends Error {}

/** Parses and validates an investigation file. Throws InvestigationFileError with a readable message. */
export function parseInvestigationFile(text: string): InvestigationFileV1 {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InvestigationFileError("Not a JSON file");
  }
  const r = investigationFileSchema.safeParse(json);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new InvestigationFileError(`Invalid investigation file at ${i?.path.join(".") || "<root>"}: ${i?.message}`);
  }
  for (const [k, v] of Object.entries(r.data.transactions)) {
    if (v.txid !== k) throw new InvestigationFileError(`Transaction key ${k} does not match its txid`);
  }
  return r.data as unknown as InvestigationFileV1;
}
