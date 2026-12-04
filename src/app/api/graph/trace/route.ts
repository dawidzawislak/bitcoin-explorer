import { ApiError, handler, json, parseAddress } from "@/server/api/http";
import { traceRequestSchema } from "@/server/api/schemas";
import { startTraceJob } from "@/server/tracing/service";

/**
 * Starts an automatic trace (BFS) as a background job. Returns 202 with the job id;
 * poll GET /api/jobs/:jobId (or subscribe to its events) and fetch /result when finished.
 */
export const POST = handler(async (request: Request) => {
  const b = traceRequestSchema.parse(await request.json().catch(() => ({})));
  const startAddresses = [...new Set(b.startAddresses.map(parseAddress))];
  const targetAddresses = [...new Set(b.targetAddresses.map(parseAddress))].filter((t) => !startAddresses.includes(t));
  if (startAddresses.length === 0) throw new ApiError(400, "no_sources", "At least one source address is required");
  const job = startTraceJob({
    startAddresses,
    targetAddresses,
    maxDepth: b.maxDepth,
    direction: b.direction,
    filters: {
      dateFrom: b.dateFrom,
      dateTo: b.dateTo,
      minAmountSats: b.minAmountSats,
      maxAmountSats: b.maxAmountSats,
      minConfirmations: b.minConfirmations,
      includeMempool: b.includeMempool,
    },
    maxAddresses: b.maxAddresses,
    maxTransactions: b.maxTransactions,
    maxTransactionsPerAddress: b.maxTransactionsPerAddress,
    maxExecutionTimeMs: b.maxExecutionTimeMs,
    stopAtTargets: b.stopAtTargets,
    stopAtCategories: b.stopAtCategories,
    strategy: b.strategy,
  });
  return json({ jobId: job.id, status: job.status }, { status: 202 });
});
