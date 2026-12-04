"use client";

import { AlertTriangle, Ban, ChevronDown, ChevronRight, Eye, Loader2, OctagonX, Route, Target } from "lucide-react";
import { useState } from "react";
import { ENTITY_CATEGORY_STYLE } from "@/domain/cluster-colors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EntityIcon } from "@/features/graph/react-flow/nodes";
import type { WireTraceResult } from "@/lib/api-client";
import { btc, shortAddr, shortTxid } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type TraceRun, useInvestigation } from "../store";
import { cancelTrace, highlightTrace, STOP_REASON_TEXT, tracePathHighlightIds } from "../trace-actions";

function Progress({ run }: { run: TraceRun }) {
  const p = run.job?.progress;
  const status = run.job?.status ?? "queued";
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs" data-testid="trace-progress">
      <Loader2 className="size-4 animate-spin text-primary" />
      <span className="font-medium">{status === "queued" ? "Queued…" : "Tracing…"}</span>
      {p && (
        <span className="text-muted-foreground">
          depth {p.currentDepth} · {p.processedAddresses} processed · {p.discoveredAddresses} discovered · {p.processedTransactions} tx · {(p.elapsedMs / 1000).toFixed(1)}s
          {p.currentAddress && <> · {shortAddr(p.currentAddress)}</>}
        </span>
      )}
      <Button size="xs" variant="destructive" onClick={() => cancelTrace(run.jobId)}>
        <Ban /> Cancel
      </Button>
    </div>
  );
}

type WirePath = WireTraceResult["paths"][number];

/** Highlights one path and zooms the graph to it. */
function viewPath(r: WireTraceResult, index: number) {
  highlightTrace(r, index);
  const ids = tracePathHighlightIds(r.paths[index].steps).filter((id) => id.startsWith("addr:") || (id.startsWith("tx:") && !id.includes("|")));
  useInvestigation.getState().focusViewport(ids);
}

/** Step-by-step view of a path in fund-flow order, with per-hop amounts. */
function PathDetail({ r, index, jobId }: { r: WireTraceResult; index: number; jobId: string }) {
  const path: WirePath = r.paths[index];
  const details = useInvestigation((s) => s.addresses);
  const pathFocus = useInvestigation((s) => s.pathFocus);
  const setPathFocus = useInvestigation((s) => s.setPathFocus);
  const select = useInvestigation((s) => s.select);
  const txById = new Map(r.transactions.map((t) => [t.txid, t]));
  const traced = new Map(r.addresses.map((a) => [a.address, a]));
  const labelOf = (a: string) => details[a]?.labels[0]?.name ?? traced.get(a)?.labels[0]?.name ?? null;
  const onlyThis = pathFocus?.jobId === jobId && pathFocus.pathIndex === index;
  return (
    <div className="mt-1 rounded border border-border/70 bg-muted/20 p-2" data-testid="trace-path-detail">
      <ol className="space-y-0.5 text-[11px]">
        {path.steps.map((st, i) => {
          const next = path.steps[i + 1];
          const tx = st.txid ? txById.get(st.txid) : undefined;
          const paid = tx && next ? tx.outputs.filter((o) => o.address === next.address).reduce((s, o) => s + BigInt(o.valueSats), 0n) : null;
          const inputs = tx ? tx.inputs.filter((x) => x.address === st.address) : [];
          const contributed = inputs.length && inputs.every((x) => x.valueSats !== null) ? inputs.reduce((s, x) => s + BigInt(x.valueSats!), 0n) : null;
          const role = traced.get(st.address)?.role;
          const label = labelOf(st.address);
          return (
            <li key={`${st.address}-${i}`}>
              <div className="flex items-center gap-1.5">
                <span className="w-4 text-right text-muted-foreground">{i}</span>
                <button className="font-mono hover:underline" onClick={() => select({ kind: "address", id: st.address }, undefined)}>
                  {shortAddr(st.address, 10, 6)}
                </button>
                {label && <span className="truncate text-foreground/80">{label}</span>}
                {role && role !== "intermediate" && (
                  <Badge variant="outline" className="h-4 px-1 text-[9px] uppercase">
                    {role === "terminal" ? "stop" : role}
                  </Badge>
                )}
              </div>
              {tx && next && (
                <div className="ml-5 flex flex-wrap items-center gap-1.5 border-l border-border/70 py-0.5 pl-3 text-muted-foreground">
                  <span>↓ tx</span>
                  <button className="font-mono hover:underline" onClick={() => select({ kind: "tx", id: tx.txid }, "transaction")}>
                    {shortTxid(tx.txid)}
                  </button>
                  <span>
                    {contributed !== null && <>in {btc(contributed.toString())} · </>}
                    paid to next {paid !== null ? btc(paid.toString()) : "—"} ({tx.inputs.length} in / {tx.outputs.length} out)
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {path.estimate && (
        <p className="mt-1 text-[11px] text-muted-foreground" title={path.estimate.caveat}>
          Estimated arriving (heuristic, {path.estimate.method}): ≈ {btc(path.estimate.finalSats)} — not a blockchain fact
        </p>
      )}
      <div className="mt-1 flex gap-1">
        <Button size="xs" variant="outline" onClick={() => viewPath(r, index)}>
          <Route /> Highlight &amp; zoom
        </Button>
        <Button
          size="xs"
          variant={onlyThis ? "default" : "outline"}
          aria-pressed={onlyThis}
          onClick={() => {
            setPathFocus(onlyThis ? null : { jobId, pathIndex: index });
            if (!onlyThis) viewPath(r, index);
          }}
        >
          <Eye /> {onlyThis ? "Showing only this path" : "Show only this path"}
        </Button>
      </div>
    </div>
  );
}

/** Expand/collapse toggle used by stops, targets and the path list. */
function ViewPathButton({ open, onClick, label = "View path" }: { open: boolean; onClick(): void; label?: string }) {
  return (
    <Button size="xs" variant="ghost" onClick={onClick} aria-expanded={open}>
      {open ? <ChevronDown /> : <ChevronRight />} {label}
    </Button>
  );
}

function Result({ run }: { run: TraceRun }) {
  const r = run.result!;
  const select = useInvestigation((s) => s.select);
  const pathFocus = useInvestigation((s) => s.pathFocus);
  const setPathFocus = useInvestigation((s) => s.setPathFocus);
  /** Expanded path detail, keyed by section so a path opens only where it was clicked. */
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (key: string, i: number) => {
    setOpen((cur) => (cur === key ? null : key));
    if (open !== key) viewPath(r, i);
  };
  const pathIndexFor = (end: string) => r.paths.findIndex((p) => p.end === end);
  const onlyPaths = pathFocus?.jobId === run.jobId && pathFocus.pathIndex === null;
  const onPathAddresses = new Set(r.paths.flatMap((p) => p.steps.map((st) => st.address)));
  const offPath = r.addresses.filter((a) => a.role !== "source" && !onPathAddresses.has(a.address)).length;
  const partial = ["timeout", "cancelled", "max_addresses", "max_transactions"].includes(r.stopReason);
  return (
    <div className="space-y-3" data-testid="trace-result">
      <div className={cn("flex flex-wrap items-center gap-2 text-xs", partial && "text-amber-300")}>
        {partial && <AlertTriangle className="size-4" />}
        <span className="font-medium" data-testid="trace-stop-reason">
          {STOP_REASON_TEXT[r.stopReason] ?? r.stopReason}
        </span>
        <span className="text-muted-foreground">
          {r.stats.addressesDiscovered} addresses ({r.stats.addressesExpanded} expanded) · {r.stats.transactionsMatched} tx · depth {r.stats.depthReached} ·{" "}
          {(r.stats.durationMs / 1000).toFixed(1)}s · via {r.providers.join(", ") || "cache"}
        </span>
        <Button size="xs" variant="outline" onClick={() => highlightTrace(r)} disabled={r.paths.length === 0}>
          <Route /> Highlight all paths
        </Button>
      </div>
      <div className="flex items-center gap-2 text-xs">
        <button
          type="button"
          role="switch"
          aria-checked={onlyPaths}
          aria-label="Only path addresses"
          disabled={r.paths.length === 0}
          onClick={() => setPathFocus(onlyPaths ? null : { jobId: run.jobId, pathIndex: null })}
          className={cn("relative h-4 w-7 shrink-0 rounded-full transition-colors disabled:opacity-40", onlyPaths ? "bg-primary" : "bg-muted")}
        >
          <span className={cn("absolute top-0.5 size-3 rounded-full bg-background transition-all", onlyPaths ? "left-3.5" : "left-0.5")} />
        </button>
        <span>
          Only show addresses on paths (source → target / stop)
          <span className="text-muted-foreground"> · hides {offPath} traced address{offPath === 1 ? "" : "es"} off-path and everything not from this trace</span>
        </span>
      </div>
      {r.stats.historyRestarts > 0 && (
        <p className="text-[11px] text-muted-foreground">
          {r.stats.historyRestarts} address histor{r.stats.historyRestarts === 1 ? "y was" : "ies were"} continued on a fallback provider (paging restarted; duplicates skipped).
        </p>
      )}
      {r.stats.edgesOutOfRange > 0 && (
        <p className="text-[11px] text-muted-foreground" data-testid="trace-edges-out-of-range">
          {r.stats.edgesOutOfRange} counterparty edge{r.stats.edgesOutOfRange === 1 ? "" : "s"} not followed (amount outside the Min/Max BTC range).
        </p>
      )}
      {r.stats.labelLookupsFailed > 0 && (
        <p className="text-[11px] text-amber-300">
          {r.stats.labelLookupsFailed} entity-label lookups failed (e.g. rate limited) — those addresses were expanded, so an exchange/mixer stop may have been missed.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold">
            <OctagonX className="size-3.5 text-red-400" /> Stopped at entities ({r.terminals.length})
          </h3>
          {r.terminals.length === 0 && <p className="text-[11px] text-muted-foreground">No exchange/mixer (or other stop category) reached.</p>}
          {r.terminals.map((t) => {
            const pi = pathIndexFor(t.address);
            return (
              <div key={t.address} className="border-b border-border/50 py-1 text-xs" data-testid="trace-terminal">
                <div className="flex items-center gap-2">
                  <EntityIcon category={t.category} className="size-3.5" />
                  <span className="font-medium" style={{ color: ENTITY_CATEGORY_STYLE[t.category].color }}>
                    {t.label}
                  </span>
                  <span className="text-muted-foreground">{ENTITY_CATEGORY_STYLE[t.category].label} · depth {t.depth}</span>
                  <button className="ml-auto font-mono hover:underline" onClick={() => select({ kind: "address", id: t.address }, "address")}>
                    {shortAddr(t.address)}
                  </button>
                  {pi >= 0 && <ViewPathButton open={open === `stop:${pi}`} onClick={() => toggle(`stop:${pi}`, pi)} />}
                </div>
                {pi >= 0 && open === `stop:${pi}` && <PathDetail r={r} index={pi} jobId={run.jobId} />}
              </div>
            );
          })}
          {(r.targetsFound.length > 0 || r.targetsNotFound.length > 0) && (
            <>
              <h3 className="mb-1 mt-3 flex items-center gap-1 text-xs font-semibold">
                <Target className="size-3.5 text-amber-400" /> Targets
              </h3>
              {r.targetsFound.map((t) => {
                const pi = pathIndexFor(t);
                return (
                  <div key={t} className="text-xs">
                    <div className="flex items-center gap-2">
                      <span className="text-green-400">found</span> <span className="font-mono">{shortAddr(t)}</span>
                      {pi >= 0 && <ViewPathButton open={open === `target:${pi}`} onClick={() => toggle(`target:${pi}`, pi)} />}
                    </div>
                    {pi >= 0 && open === `target:${pi}` && <PathDetail r={r} index={pi} jobId={run.jobId} />}
                  </div>
                );
              })}
              {r.targetsNotFound.map((t) => (
                <div key={t} className="text-xs text-muted-foreground">
                  not found within limits <span className="font-mono">{shortAddr(t)}</span>
                </div>
              ))}
            </>
          )}
          {r.errors.length > 0 && (
            <>
              <h3 className="mb-1 mt-3 text-xs font-semibold text-destructive">Errors ({r.errors.length})</h3>
              {r.errors.map((e) => (
                <div key={e.address} className="text-[11px] text-muted-foreground">
                  <span className="font-mono">{shortAddr(e.address)}</span>: {e.message}
                </div>
              ))}
            </>
          )}
        </div>
        <div>
          <h3 className="mb-1 text-xs font-semibold">Paths ({r.paths.length})</h3>
          {r.paths.length === 0 && <p className="text-[11px] text-muted-foreground">No path to a target or stop entity.</p>}
          {r.paths.map((p, i) => (
            <div key={`${p.end}-${i}`} className="border-b border-border/50 py-1 text-xs" data-testid="trace-path">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-[10px]">
                  {p.kind === "target" ? "target" : (p.terminal?.category ?? "stop")}
                </Badge>
                <span className="font-mono">{shortAddr(p.steps[0].address)}</span>→<span className="font-mono">{shortAddr(p.steps.at(-1)!.address)}</span>
                <span className="text-muted-foreground">
                  {p.hops} hop{p.hops === 1 ? "" : "s"}
                  {p.terminal && ` · ${p.terminal.label}`}
                </span>
                <span className="ml-auto" />
                <ViewPathButton open={open === `path:${i}`} onClick={() => toggle(`path:${i}`, i)} label="View" />
              </div>
              {open === `path:${i}` && <PathDetail r={r} index={i} jobId={run.jobId} />}
              {p.estimate ? (
                <div className="text-[11px] text-muted-foreground" title={p.estimate.caveat}>
                  Estimated (heuristic, {p.estimate.method}): ≈ {btc(p.estimate.finalSats)} — not a blockchain fact
                </div>
              ) : (
                <div className="text-[11px] text-muted-foreground">No value estimate (mixed directions or incomplete input data).</div>
              )}
            </div>
          ))}
          <p className="mt-2 text-[10px] text-muted-foreground">
            A path is a chain of transactions in which each address was an input of the next — a structural link, not proof that specific coins moved
            along it.
          </p>
        </div>
      </div>
    </div>
  );
}

export function TracePanel() {
  const traces = useInvestigation((s) => s.traces);
  if (traces.length === 0) return <p className="p-4 text-xs text-muted-foreground">No traces yet. Start one from the sidebar or a node&apos;s context menu.</p>;
  return (
    <div className="space-y-4 p-4" data-testid="trace-panel">
      {traces.map((run) => (
        <section key={run.jobId} className="rounded border border-border p-3">
          <div className="mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="font-mono">{run.jobId.slice(0, 8)}</span>
            <span>{run.summary}</span>
            {run.job && <Badge variant="outline" className="text-[10px]">{run.job.status}</Badge>}
          </div>
          {run.error ? (
            <p className="text-xs text-destructive">{run.error}</p>
          ) : run.result ? (
            <Result run={run} />
          ) : (
            <Progress run={run} />
          )}
        </section>
      ))}
    </div>
  );
}
