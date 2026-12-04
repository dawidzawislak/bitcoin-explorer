"use client";

import { useState } from "react";
import { validateBitcoinAddress } from "@/domain/address";
import { ENTITY_CATEGORY_STYLE } from "@/domain/cluster-colors";
import { ENTITY_CATEGORIES, type EntityCategory } from "@/domain/models";
import { COUNTERPARTY_STRATEGIES, COUNTERPARTY_STRATEGY_LABELS, type CounterpartyStrategyName, type TraceDirection } from "@/domain/tracing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { buildExploreBody, FilterFormError } from "../explore-request";
import { DEFAULT_EXPLORE_FILTERS, useInvestigation } from "../store";
import { startTrace } from "../trace-actions";
import { ExploreFiltersForm } from "./ExploreFiltersForm";

const textareaCls =
  "min-h-16 w-full rounded-lg border border-input bg-transparent px-2 py-1.5 font-mono text-[11px] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";
const selectCls = "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs dark:bg-input/30";

function parseList(text: string): { ok: string[]; bad: string[] } {
  const items = [...new Set(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
  const ok: string[] = [];
  const bad: string[] = [];
  for (const i of items) {
    const v = validateBitcoinAddress(i);
    if (v.valid && v.network === "mainnet") ok.push(v.address);
    else bad.push(i);
  }
  return { ok, bad };
}

function NumberField({ id, label, value, onChange, min, max }: { id: string; label: string; value: number; onChange(v: number): void; min: number; max: number }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[11px] text-muted-foreground">
        {label}
      </Label>
      <Input id={id} type="number" min={min} max={max} className="h-8 text-xs" value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
    </div>
  );
}

export function TraceDialog({ initialSources, onClose }: { initialSources: string[]; onClose(): void }) {
  const [sources, setSources] = useState(initialSources.join("\n"));
  const [targets, setTargets] = useState("");
  const [direction, setDirection] = useState<TraceDirection>("outgoing");
  const [maxDepth, setMaxDepth] = useState(3);
  const [strategy, setStrategy] = useState<CounterpartyStrategyName>("all");
  const [stopCats, setStopCats] = useState<EntityCategory[]>(["exchange", "mixer"]);
  const [stopAtTargets, setStopAtTargets] = useState(true);
  const [maxAddresses, setMaxAddresses] = useState(100);
  const [maxTransactions, setMaxTransactions] = useState(300);
  const [perAddress, setPerAddress] = useState(25);
  const [timeLimitS, setTimeLimitS] = useState(120);
  const [filters, setFilters] = useState({ ...useInvestigation.getState().exploreFilters, excludeKnownEntities: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const s = parseList(sources);
    const t = parseList(targets);
    if (s.bad.length || t.bad.length) return setError(`Invalid mainnet address: ${[...s.bad, ...t.bad].join(", ")}`);
    if (s.ok.length === 0) return setError("Enter at least one source address");
    let f;
    try {
      f = buildExploreBody(s.ok[0], "both", { ...DEFAULT_EXPLORE_FILTERS, ...filters }, Math.floor(Date.now() / 1000));
    } catch (e) {
      return setError(e instanceof FilterFormError ? e.message : String(e));
    }
    setBusy(true);
    const id = await startTrace({
      startAddresses: s.ok,
      targetAddresses: t.ok,
      direction,
      maxDepth,
      strategy,
      stopAtCategories: stopCats,
      stopAtTargets,
      maxAddresses,
      maxTransactions,
      maxTransactionsPerAddress: perAddress,
      maxExecutionTimeMs: timeLimitS * 1000,
      dateFrom: f.dateFrom,
      dateTo: f.dateTo,
      minAmountSats: f.minAmountSats,
      maxAmountSats: f.maxAmountSats,
      minConfirmations: f.minConfirmations,
      includeMempool: f.includeMempool,
    });
    setBusy(false);
    if (id) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-testid="trace-dialog">
        <DialogHeader>
          <DialogTitle>Automatic tracing</DialogTitle>
          <DialogDescription>
            Breadth-first search from the source addresses. Branches stop at the selected entity categories (they are reported, not expanded).
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="tr-sources" className="text-[11px] text-muted-foreground">
                Source addresses (one per line)
              </Label>
              <textarea id="tr-sources" className={textareaCls} value={sources} onChange={(e) => setSources(e.target.value)} spellCheck={false} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tr-targets" className="text-[11px] text-muted-foreground">
                Destination addresses (optional)
              </Label>
              <textarea id="tr-targets" className={textareaCls} value={targets} onChange={(e) => setTargets(e.target.value)} spellCheck={false} />
              {targets.trim() && (
                <div className="flex items-start gap-2 rounded border border-border p-2 text-xs">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={stopAtTargets}
                    aria-label="Stop at destination addresses"
                    onClick={() => setStopAtTargets((v) => !v)}
                    className={`relative mt-0.5 h-4 w-7 shrink-0 rounded-full transition-colors ${stopAtTargets ? "bg-primary" : "bg-muted"}`}
                  >
                    <span className={`absolute top-0.5 size-3 rounded-full bg-background transition-all ${stopAtTargets ? "left-3.5" : "left-0.5"}`} />
                  </button>
                  <div>
                    <div className="font-medium">Stop at destination addresses</div>
                    <div className="text-[11px] text-muted-foreground">
                      {stopAtTargets
                        ? "On: a destination is not traced further, and the trace ends once all destinations are found."
                        : "Off: destinations are reported when reached, but tracing continues through and past them."}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Trace direction">
              {(["outgoing", "incoming", "both"] as const).map((d) => (
                <Button key={d} size="sm" variant={direction === d ? "default" : "outline"} aria-pressed={direction === d} onClick={() => setDirection(d)}>
                  {d === "outgoing" ? "Outgoing" : d === "incoming" ? "Incoming" : "Both"}
                </Button>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="tr-strategy" className="text-[11px] text-muted-foreground">
                Counterparty strategy
              </Label>
              <select id="tr-strategy" className={selectCls} value={strategy} onChange={(e) => setStrategy(e.target.value as CounterpartyStrategyName)}>
                {COUNTERPARTY_STRATEGIES.map((s) => (
                  <option key={s} value={s} className="bg-popover">
                    {COUNTERPARTY_STRATEGY_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="mb-1 text-[11px] text-muted-foreground">Stop exploring at</div>
              <div className="flex flex-wrap gap-1" data-testid="trace-stop-categories">
                {ENTITY_CATEGORIES.map((c) => {
                  const on = stopCats.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setStopCats((cur) => (on ? cur.filter((x) => x !== c) : [...cur, c]))}
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${on ? "border-red-400/60 bg-red-500/10 text-foreground" : "border-border text-muted-foreground"}`}
                    >
                      <span className="inline-block size-2 rounded-full" style={{ background: ENTITY_CATEGORY_STYLE[c].color }} />
                      {ENTITY_CATEGORY_STYLE[c].label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <NumberField id="tr-depth" label="Max depth" value={maxDepth} onChange={setMaxDepth} min={1} max={8} />
              <NumberField id="tr-time" label="Time limit (s)" value={timeLimitS} onChange={setTimeLimitS} min={1} max={900} />
              <NumberField id="tr-addr" label="Max addresses" value={maxAddresses} onChange={setMaxAddresses} min={1} max={1000} />
              <NumberField id="tr-tx" label="Max transactions" value={maxTransactions} onChange={setMaxTransactions} min={1} max={5000} />
              <NumberField id="tr-per" label="Max tx per address" value={perAddress} onChange={setPerAddress} min={1} max={200} />
            </div>
            <ExploreFiltersForm idPrefix="tr" value={filters} onChange={(p) => setFilters((f) => ({ ...f, ...p }))} hide={["maxTransactions", "excludeKnownEntities"]} />
          </div>
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            Start trace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
