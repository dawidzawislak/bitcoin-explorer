"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BadgeCheck, Crosshair, Eye, EyeOff, Loader2, Plus, RotateCcw, Search, Trash2, Workflow, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ENTITY_CATEGORY_STYLE } from "@/domain/cluster-colors";
import { deriveEntities } from "@/domain/entities";
import { type AddressLabel, ENTITY_CATEGORIES } from "@/domain/models";
import { computeClusterView } from "@/features/graph/cluster-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { shortAddr } from "@/lib/format";
import { addAddress, exploreAddress } from "../actions";
import { type CategoryFilter, DEFAULT_EXPLORE_FILTERS, useInvestigation } from "../store";
import { ExploreFiltersForm } from "./ExploreFiltersForm";
import { TraceDialog } from "./TraceDialog";
import { EntityIcon } from "@/features/graph/react-flow/nodes";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 px-4 py-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function Sidebar({ search, onSearch }: { search: string; onSearch(v: string): void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const { addresses, graphAddresses, transactions, viewMode, setViewMode, hiddenClusters, toggleCluster, select, reset } = useInvestigation();
  const { exploreFilters, setExploreFilters, focusedAddress, exploring, highlighted, setHighlighted } = useInvestigation();
  const focusBusy = focusedAddress ? exploring.includes(focusedAddress) : false;
  const [traceOpen, setTraceOpen] = useState(false);
  const [tab, setTab] = useState<"view" | "exploration">("view");
  const runningTraces = useInvestigation((s) => s.traces.filter((t) => !t.result && !t.error).length);

  const { colorMode, setColorMode, soloCluster, setSoloCluster, hiddenCategories, toggleCategory } = useInvestigation();
  const clusterView = useMemo(() => computeClusterView(colorMode, addresses, graphAddresses, transactions), [colorMode, addresses, graphAddresses, transactions]);
  const clusters = clusterView.clusters;

  const entities = useMemo(() => {
    const byAddress: Record<string, AddressLabel[]> = {};
    for (const a of graphAddresses) if (addresses[a]) byAddress[a] = addresses[a].labels as AddressLabel[];
    return deriveEntities(byAddress);
  }, [addresses, graphAddresses]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<CategoryFilter, number>();
    for (const a of graphAddresses) {
      if (!addresses[a]) continue;
      const c: CategoryFilter = addresses[a].labels[0]?.category ?? "unlabelled";
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return counts;
  }, [addresses, graphAddresses]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    const ok = await addAddress(value);
    setBusy(false);
    if (ok) setValue("");
  }

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-border bg-sidebar" data-testid="sidebar">
      <Tabs value={tab} onValueChange={(v) => setTab(v as "view" | "exploration")} className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList variant="line" className="w-full shrink-0 justify-start rounded-none border-b border-border px-2">
          <TabsTrigger value="view" className="flex-none">
            View
          </TabsTrigger>
          <TabsTrigger value="exploration" className="flex-none">
            Exploration
            {(runningTraces > 0 || exploring.length > 0) && <Loader2 className="size-3 animate-spin text-primary" aria-label="running" />}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="view" className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Section title="Add address">
            <form onSubmit={onSubmit} className="flex gap-2">
              <Input
                aria-label="Bitcoin address"
                placeholder="bc1… / 1… / 3…"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="font-mono text-xs"
                spellCheck={false}
              />
              <Button type="submit" size="icon" disabled={busy} aria-label="Add address">
                <Plus />
              </Button>
            </form>
          </Section>
          <Separator />
          <Section title="Search graph">
            <div className="relative">
              <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
              <Input aria-label="Search graph" placeholder="address, label, txid" value={search} onChange={(e) => onSearch(e.target.value)} className="pl-8 text-xs" />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {graphAddresses.length} addresses · {Object.keys(transactions).length} transactions
            </p>
            {highlighted.length > 0 && (
              <Button size="xs" variant="outline" onClick={() => setHighlighted([])}>
                <X /> Clear highlight ({highlighted.filter((h) => h.startsWith("addr:") || h.startsWith("tx:")).length} nodes)
              </Button>
            )}
          </Section>
          <Separator />
          <Section title="View">
            <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Graph view">
              <Button size="sm" variant={viewMode === "bipartite" ? "default" : "outline"} onClick={() => setViewMode("bipartite")} aria-pressed={viewMode === "bipartite"}>
                Address ↔ Tx
              </Button>
              <Button size="sm" variant={viewMode === "address" ? "default" : "outline"} onClick={() => setViewMode("address")} aria-pressed={viewMode === "address"}>
                Address only
              </Button>
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              {viewMode === "bipartite"
                ? "Exact UTXO structure: inputs → transaction → outputs."
                : "Simplified: an edge means “source was an input and target an output of the same tx” — not that source funded target."}
            </p>
          </Section>
          <Separator />
          <Section title={`Clusters (${clusters.length})`}>
            <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Colour by">
              {(
                [
                  ["provider", "Provider"],
                  ["local", "Inferred"],
                  ["none", "None"],
                ] as const
              ).map(([mode, label]) => (
                <Button key={mode} size="xs" variant={colorMode === mode ? "default" : "outline"} aria-pressed={colorMode === mode} onClick={() => setColorMode(mode)}>
                  {label}
                </Button>
              ))}
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">
              {colorMode === "provider"
                ? "Colour by provider-reported clusters (WalletExplorer: common-input-ownership)."
                : colorMode === "local"
                  ? `Colour by clusters inferred locally from co-spent inputs in the loaded transactions (coinjoin-like txs skipped${clusterView.skippedTxids.length ? `: ${clusterView.skippedTxids.length}` : ""}).`
                  : "Cluster colouring disabled."}
            </p>
            {colorMode !== "none" && clusters.length === 0 && <p className="text-[11px] text-muted-foreground">No clustered addresses on the graph.</p>}
            <ul className="space-y-1" data-testid="cluster-list">
              {clusters.map((c) => {
                const hidden = hiddenClusters.includes(c.id);
                const solo = soloCluster === c.id;
                return (
                  <li key={c.id} className="flex items-center gap-2 text-xs">
                    <span className="inline-block size-3 shrink-0 rounded-full" style={{ background: c.color }} />
                    <button
                      className="min-w-0 flex-1 truncate text-left hover:underline"
                      title={`${c.id} · ${c.origin}${c.heuristic ? ` (${c.heuristic})` : ""} · confidence ${Math.round(c.confidence * 100)}%`}
                      onClick={() => useInvestigation.getState().focusCluster(c.id)}
                    >
                      {c.label ?? (c.origin === "locally-inferred" ? `inferred ${shortAddr(c.members[0], 6, 0)}` : shortAddr(c.id.split(":")[1] ?? c.id, 8, 0))}
                    </button>
                    <span className="text-muted-foreground">{c.members.length}</span>
                    <button onClick={() => setSoloCluster(solo ? null : c.id)} aria-label={solo ? "Stop focusing cluster" : "Focus cluster"} aria-pressed={solo} className={solo ? "text-primary" : "text-muted-foreground hover:text-foreground"}>
                      <Crosshair className="size-3.5" />
                    </button>
                    <button onClick={() => toggleCluster(c.id)} aria-label={hidden ? "Show cluster" : "Hide cluster"} className="text-muted-foreground hover:text-foreground">
                      {hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="text-[10px] text-muted-foreground">Clusters are heuristics that suggest common control — never verified identities.</p>
          </Section>
          <Separator />
          <Section title={`Entities (${entities.length})`}>
            {entities.length === 0 && <p className="text-[11px] text-muted-foreground">No labelled addresses on the graph.</p>}
            <ul className="space-y-1" data-testid="entity-list">
              {entities.map((e) => (
                <li key={e.id} className="flex items-center gap-2 text-xs">
                  <EntityIcon category={e.category} className="size-3.5 shrink-0" />
                  <button className="min-w-0 flex-1 truncate text-left hover:underline" title={`Sources: ${e.sources.join(", ")}`} onClick={() => select({ kind: "address", id: e.addresses[0] }, "address")}>
                    {e.name}
                  </button>
                  {e.verified ? (
                    <BadgeCheck className="size-3.5 shrink-0 text-green-400" aria-label="verified" />
                  ) : (
                    <span className="text-[9px] uppercase text-muted-foreground">unverified</span>
                  )}
                  <span className="text-muted-foreground">{e.addresses.length}</span>
                </li>
              ))}
            </ul>
            <div className="pt-1 text-[10px] uppercase tracking-wider text-muted-foreground">Show categories</div>
            <div className="flex flex-wrap gap-1" data-testid="category-filters">
              {[...ENTITY_CATEGORIES, "unlabelled" as const].map((c) => {
                const hidden = hiddenCategories.includes(c);
                const count = categoryCounts.get(c) ?? 0;
                const style = c === "unlabelled" ? { label: "Unlabelled", color: "#64748b" } : ENTITY_CATEGORY_STYLE[c];
                return (
                  <button
                    key={c}
                    onClick={() => toggleCategory(c)}
                    aria-pressed={!hidden}
                    className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${hidden ? "border-border text-muted-foreground line-through opacity-60" : "border-border/80"}`}
                  >
                    <span className="inline-block size-2 rounded-full" style={{ background: style.color }} />
                    {style.label}
                    {count > 0 && <span className="text-muted-foreground">{count}</span>}
                  </button>
                );
              })}
            </div>
          </Section>
          <div className="mt-auto p-4">
            <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={reset} disabled={graphAddresses.length === 0}>
              <Trash2 /> Clear graph
            </Button>
          </div>
        </TabsContent>
        <TabsContent value="exploration" className="relative min-h-0 flex-1 overflow-y-auto">
          <Section title="Manual exploration">
            <p className="text-[11px] leading-snug text-muted-foreground">Right-click a node to explore. These filters apply to quick exploration.</p>
            <ExploreFiltersForm idPrefix="sb" value={exploreFilters} onChange={setExploreFilters} />
            <div className="flex items-center justify-between pt-1">
              <span className="truncate text-[11px] text-muted-foreground" title={focusedAddress ?? ""}>
                {focusedAddress ? `Focused: ${shortAddr(focusedAddress)}` : "No address focused"}
              </span>
              <Button size="icon-xs" variant="ghost" aria-label="Reset filters" onClick={() => setExploreFilters(DEFAULT_EXPLORE_FILTERS)}>
                <RotateCcw />
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              <Button size="xs" variant="outline" disabled={!focusedAddress || focusBusy} onClick={() => focusedAddress && exploreAddress(focusedAddress, "incoming")} aria-label="Explore incoming">
                <ArrowDownLeft /> In
              </Button>
              <Button size="xs" variant="outline" disabled={!focusedAddress || focusBusy} onClick={() => focusedAddress && exploreAddress(focusedAddress, "outgoing")} aria-label="Explore outgoing">
                <ArrowUpRight /> Out
              </Button>
              <Button size="xs" variant="outline" disabled={!focusedAddress || focusBusy} onClick={() => focusedAddress && exploreAddress(focusedAddress, "both")} aria-label="Explore both">
                <ArrowLeftRight /> Both
              </Button>
            </div>
          </Section>
          <Separator />
          <Section title="Automatic tracing">
            <p className="text-[11px] leading-snug text-muted-foreground">BFS from one or more sources; stops at exchanges and mixers by default.</p>
            <Button size="sm" variant="outline" className="w-full" onClick={() => setTraceOpen(true)}>
              <Workflow /> New trace…
            </Button>
            {runningTraces > 0 && (
              <button className="flex w-full items-center gap-1.5 text-[11px] text-primary" onClick={() => useInvestigation.getState().setBottomTab("trace")}>
                <Loader2 className="size-3 animate-spin" /> {runningTraces} trace{runningTraces === 1 ? "" : "s"} running
              </button>
            )}
          </Section>
        </TabsContent>
      </Tabs>
      {traceOpen && <TraceDialog initialSources={focusedAddress ? [focusedAddress] : []} onClose={() => setTraceOpen(false)} />}
    </aside>
  );
}
