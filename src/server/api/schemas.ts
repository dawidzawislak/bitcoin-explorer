import { z } from "zod";
import { ENTITY_CATEGORIES } from "@/domain/models";
import { COUNTERPARTY_STRATEGIES } from "@/domain/tracing";

const satsString = z
  .string()
  .regex(/^\d{1,16}$/, "amount must be an integer number of satoshis")
  .transform((s) => BigInt(s));

const isoDate = z.iso.datetime({ offset: true }).transform((s) => Math.floor(Date.parse(s) / 1000));

/** POST /api/graph/explore body. Amounts are satoshi integer strings; dates are ISO-8601. */
export const exploreRequestSchema = z
  .object({
    address: z.string().min(1).max(100),
    direction: z.enum(["incoming", "outgoing", "both"]),
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    minAmountSats: satsString.optional(),
    maxAmountSats: satsString.optional(),
    minConfirmations: z.number().int().min(0).max(1_000_000).optional(),
    maxTransactions: z.number().int().min(1).max(200).default(50),
    includeMempool: z.boolean().default(true),
    excludeKnownEntities: z.boolean().default(false),
  })
  .refine((v) => v.dateFrom === undefined || v.dateTo === undefined || v.dateFrom <= v.dateTo, {
    message: "dateFrom must be before dateTo",
    path: ["dateFrom"],
  })
  .refine((v) => v.minAmountSats === undefined || v.maxAmountSats === undefined || v.minAmountSats <= v.maxAmountSats, {
    message: "minAmountSats must not exceed maxAmountSats",
    path: ["minAmountSats"],
  });

export type ExploreRequestBody = z.input<typeof exploreRequestSchema>;

/** Hard caps protecting providers from excessive traversal (validated server-side). */
export const TRACE_LIMITS = {
  maxStartAddresses: 20,
  maxTargetAddresses: 50,
  maxDepth: 8,
  maxAddresses: 1000,
  maxTransactions: 5000,
  maxTransactionsPerAddress: 200,
  maxExecutionTimeMs: 15 * 60_000,
} as const;

/** POST /api/graph/trace body. */
export const traceRequestSchema = z
  .object({
    startAddresses: z.array(z.string().min(1).max(100)).min(1).max(TRACE_LIMITS.maxStartAddresses),
    targetAddresses: z.array(z.string().min(1).max(100)).max(TRACE_LIMITS.maxTargetAddresses).default([]),
    maxDepth: z.number().int().min(1).max(TRACE_LIMITS.maxDepth).default(3),
    direction: z.enum(["incoming", "outgoing", "both"]).default("outgoing"),
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    minAmountSats: satsString.optional(),
    maxAmountSats: satsString.optional(),
    minConfirmations: z.number().int().min(0).max(1_000_000).optional(),
    includeMempool: z.boolean().default(true),
    maxAddresses: z.number().int().min(1).max(TRACE_LIMITS.maxAddresses).default(100),
    maxTransactions: z.number().int().min(1).max(TRACE_LIMITS.maxTransactions).default(300),
    maxTransactionsPerAddress: z.number().int().min(1).max(TRACE_LIMITS.maxTransactionsPerAddress).default(25),
    maxExecutionTimeMs: z.number().int().min(1_000).max(TRACE_LIMITS.maxExecutionTimeMs).default(120_000),
    stopAtTargets: z.boolean().default(true),
    stopAtCategories: z.array(z.enum(ENTITY_CATEGORIES)).default(["exchange", "mixer"]),
    strategy: z.enum(COUNTERPARTY_STRATEGIES).default("all"),
  })
  .refine((v) => v.dateFrom === undefined || v.dateTo === undefined || v.dateFrom <= v.dateTo, {
    message: "dateFrom must be before dateTo",
    path: ["dateFrom"],
  })
  .refine((v) => v.minAmountSats === undefined || v.maxAmountSats === undefined || v.minAmountSats <= v.maxAmountSats, {
    message: "minAmountSats must not exceed maxAmountSats",
    path: ["minAmountSats"],
  });

export type TraceRequestBody = z.input<typeof traceRequestSchema>;
