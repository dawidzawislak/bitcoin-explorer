"use client";

import { toast } from "sonner";
import type { TraceRequestBody } from "@/server/api/schemas";
import { api, type WireTraceResult } from "@/lib/api-client";
import { loadMissingDetails } from "./actions";
import { addrNodeId, getInvestigation, txNodeId } from "./store";

const POLL_MS = 750;
const polling = new Set<string>();

export const STOP_REASON_TEXT: Record<string, string> = {
  completed: "Completed — every reachable branch within the limits was explored",
  max_depth: "Reached maximum depth (deeper history exists)",
  max_addresses: "Address limit reached (results truncated)",
  max_transactions: "Transaction limit reached (results truncated)",
  timeout: "Time limit reached (partial result)",
  cancelled: "Cancelled (partial result)",
  targets_found: "All targets found",
};

function summarize(b: TraceRequestBody): string {
  const s = b.startAddresses.length;
  const t = b.targetAddresses?.length ?? 0;
  const stops = b.stopAtCategories?.length ? `stop at ${b.stopAtCategories.join("/")}` : "no entity stops";
  return `${s} source${s === 1 ? "" : "s"}${t ? ` → ${t} target${t === 1 ? "" : "s"}` : ""} · ${b.direction ?? "outgoing"} · depth ${b.maxDepth ?? 3} · ${stops}`;
}

/** Ids of nodes/edges along a trace path (both graph views). */
export function tracePathHighlightIds(steps: WireTraceResult["paths"][number]["steps"]): string[] {
  const ids: string[] = [];
  steps.forEach((st, i) => {
    ids.push(addrNodeId(st.address));
    const next = steps[i + 1];
    if (st.txid && next) {
      const tid = txNodeId(st.txid);
      ids.push(tid, `${tid}|in|${st.address}`, `${tid}|out|${next.address}`, `proj|${st.address}|${next.address}`);
    }
  });
  return ids;
}

export function highlightTrace(result: WireTraceResult, onlyPath?: number) {
  const paths = onlyPath === undefined ? result.paths : [result.paths[onlyPath]];
  getInvestigation().setHighlighted([...new Set(paths.flatMap((p) => tracePathHighlightIds(p.steps)))]);
}

async function finish(jobId: string) {
  const s = getInvestigation();
  try {
    const { result } = await api.getJobResult(jobId);
    s.upsertTrace(jobId, { result });
    const added = getInvestigation().applyTraceResult(jobId);
    highlightTrace(result);
    loadMissingDetails(added);
    const terminals = result.terminals.length;
    const parts = [
      `${result.stats.addressesDiscovered} addresses, ${result.stats.transactionsMatched} transactions`,
      result.targetsFound.length ? `${result.targetsFound.length} target(s) found` : null,
      terminals ? `${terminals} exchange/mixer stop(s)` : null,
    ].filter(Boolean);
    toast.success("Trace finished", { description: `${STOP_REASON_TEXT[result.stopReason] ?? result.stopReason}. ${parts.join(" · ")}` });
  } catch (e) {
    s.upsertTrace(jobId, { error: (e as Error).message });
    toast.error("Trace failed", { description: (e as Error).message });
  }
}

async function poll(jobId: string) {
  if (polling.has(jobId)) return;
  polling.add(jobId);
  try {
    for (;;) {
      const job = await api.getJob(jobId);
      getInvestigation().upsertTrace(jobId, { job });
      if (job.finishedAt !== null) {
        if (job.hasResult) await finish(jobId);
        else {
          getInvestigation().upsertTrace(jobId, { error: job.error ?? `Job ${job.status}` });
          toast.error("Trace failed", { description: job.error ?? job.status });
        }
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } catch (e) {
    getInvestigation().upsertTrace(jobId, { error: (e as Error).message });
  } finally {
    polling.delete(jobId);
  }
}

export async function startTrace(body: TraceRequestBody): Promise<string | null> {
  try {
    const { jobId } = await api.startTrace(body);
    const s = getInvestigation();
    s.upsertTrace(jobId, { summary: summarize(body), direction: body.direction ?? "outgoing" });
    s.setBottomTab("trace");
    void poll(jobId);
    return jobId;
  } catch (e) {
    toast.error("Could not start trace", { description: (e as Error).message });
    return null;
  }
}

export async function cancelTrace(jobId: string) {
  try {
    await api.cancelJob(jobId);
    toast.info("Cancelling trace…", { description: "The partial result will be shown." });
  } catch (e) {
    toast.error("Cancel failed", { description: (e as Error).message });
  }
}
