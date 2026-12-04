import "server-only";
import type { TraceRequestBody } from "@/server/api/schemas";
import { getJobRunner } from "@/server/jobs";
import { getProviderManager } from "@/server/providers";
import { getMergedLabels, persist } from "@/server/services/address-service";
import { runTrace, type TraceParams, type TraceResult } from "./engine";

const TRACE_RATE_LIMIT_WAIT_MS = 30_000;

/** Submits a trace as a background job. `params` must already be validated and canonicalised. */
export function startTraceJob(params: TraceParams) {
  const manager = getProviderManager();
  return getJobRunner().submit<TraceParams & { request?: TraceRequestBody }, TraceResult>("trace", params, async (ctx) => {
    const result = await runTrace(
      params,
      {
        // Background job: queue for rate-limit tokens instead of skipping providers after 2 s
        // (bounded by the trace's own time limit via the abort signal).
        getAddressTransactions: (address, options, signal) => manager.getAddressTransactions(address, options, signal, { rateLimitWaitMs: TRACE_RATE_LIMIT_WAIT_MS }),
        getLabels: async (address, signal) => (await getMergedLabels(address, signal)).labels,
        prefetchLabels: (addresses, signal) => manager.prefetchAttribution(addresses, signal),
      },
      {
        signal: ctx.signal,
        onProgress: (p) =>
          ctx.report({
            currentDepth: p.depth,
            processedAddresses: p.processedAddresses,
            discoveredAddresses: p.discoveredAddresses,
            processedTransactions: p.processedTransactions,
            queueSize: p.queueSize,
            currentAddress: p.currentAddress,
            elapsedMs: p.elapsedMs,
          }),
      },
    );
    if (result.transactions.length) persist((r) => r.upsertTransactions(result.transactions));
    return { result, cancelled: result.stopReason === "cancelled" };
  });
}
