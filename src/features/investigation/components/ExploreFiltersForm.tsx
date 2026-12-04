"use client";

import { TIME_RANGE_LABELS, TIME_RANGE_PRESETS, type TimeRangePreset } from "@/domain/explore";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ExploreFilterForm } from "../store";

const selectCls =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

/** Controlled exploration filter form (shared by sidebar defaults and the explore dialog). */
export function ExploreFiltersForm({
  value,
  onChange,
  idPrefix,
  hide = [],
}: {
  value: ExploreFilterForm;
  onChange(patch: Partial<ExploreFilterForm>): void;
  idPrefix: string;
  /** Fields not applicable in this context (e.g. tracing has its own limits). */
  hide?: ("maxTransactions" | "excludeKnownEntities")[];
}) {
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <div className="space-y-2 text-xs">
      <div className="space-y-1">
        <Label htmlFor={id("range")} className="text-[11px] text-muted-foreground">
          Time range
        </Label>
        <select id={id("range")} className={selectCls} value={value.timeRange} onChange={(e) => onChange({ timeRange: e.target.value as TimeRangePreset })}>
          {TIME_RANGE_PRESETS.map((p) => (
            <option key={p} value={p} className="bg-popover">
              {TIME_RANGE_LABELS[p]}
            </option>
          ))}
        </select>
      </div>
      {value.timeRange === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={id("from")} className="text-[11px] text-muted-foreground">
              From (UTC)
            </Label>
            <Input id={id("from")} type="date" className="h-8 text-xs" value={value.customFrom} onChange={(e) => onChange({ customFrom: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("to")} className="text-[11px] text-muted-foreground">
              To (UTC)
            </Label>
            <Input id={id("to")} type="date" className="h-8 text-xs" value={value.customTo} onChange={(e) => onChange({ customTo: e.target.value })} />
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={id("min")} className="text-[11px] text-muted-foreground">
            Min BTC
          </Label>
          <Input id={id("min")} inputMode="decimal" placeholder="0" className="h-8 font-mono text-xs" value={value.minAmountBtc} onChange={(e) => onChange({ minAmountBtc: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("max")} className="text-[11px] text-muted-foreground">
            Max BTC
          </Label>
          <Input id={id("max")} inputMode="decimal" placeholder="∞" className="h-8 font-mono text-xs" value={value.maxAmountBtc} onChange={(e) => onChange({ maxAmountBtc: e.target.value })} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={id("conf")} className="text-[11px] text-muted-foreground">
            Min confirmations
          </Label>
          <Input id={id("conf")} inputMode="numeric" placeholder="0" className="h-8 text-xs" value={value.minConfirmations} onChange={(e) => onChange({ minConfirmations: e.target.value })} />
        </div>
        {!hide.includes("maxTransactions") && <div className="space-y-1">
          <Label htmlFor={id("maxtx")} className="text-[11px] text-muted-foreground">
            Max transactions
          </Label>
          <Input
            id={id("maxtx")}
            type="number"
            min={1}
            max={200}
            className="h-8 text-xs"
            value={value.maxTransactions}
            onChange={(e) => onChange({ maxTransactions: Math.min(200, Math.max(1, Number(e.target.value) || 1)) })}
          />
        </div>}
      </div>
      {(value.minAmountBtc.trim() || value.maxAmountBtc.trim()) && (
        <p className="text-[11px] leading-snug text-muted-foreground">
          Min/Max BTC apply per counterparty: the amount it received (outgoing) or contributed (incoming) in each transaction.
        </p>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={value.includeMempool} onChange={(e) => onChange({ includeMempool: e.target.checked })} className="accent-primary" />
        Include mempool (unconfirmed)
      </label>
      {!hide.includes("excludeKnownEntities") && <label className="flex items-center gap-2">
        <input type="checkbox" checked={value.excludeKnownEntities} onChange={(e) => onChange({ excludeKnownEntities: e.target.checked })} className="accent-primary" />
        Don&apos;t add known entities (exchanges, services…)
      </label>}
    </div>
  );
}
