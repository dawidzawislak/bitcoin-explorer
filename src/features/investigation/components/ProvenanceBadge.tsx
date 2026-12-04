import type { Provenance } from "@/domain/models";
import { ago, dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Compact provenance indicator: source provider, cache status, fallback chain, fetch time. */
export function ProvenanceBadge({ provenance, className }: { provenance: Provenance | null | undefined; className?: string }) {
  if (!provenance) return <span className={cn("text-[10px] text-muted-foreground", className)}>source unknown</span>;
  const kind = provenance.kind === "inferred" ? "heuristic" : provenance.kind;
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground", className)}
      title={[
        `Provider: ${provenance.provider}`,
        `Kind: ${kind}`,
        `Fetched: ${dateTime(provenance.fetchedAt)}`,
        provenance.cached ? "Served from cache" : "Fresh",
        provenance.fallbackFrom?.length ? `Fallback after: ${provenance.fallbackFrom.join(", ")}` : "",
        provenance.heuristic ? `Heuristic: ${provenance.heuristic}` : "",
        provenance.resource ? `Resource: ${provenance.resource}` : "",
      ]
        .filter(Boolean)
        .join("\n")}
      data-testid="provenance"
    >
      <span className="font-medium text-foreground/80">{provenance.provider}</span>
      <span>· {kind}</span>
      {provenance.cached && <span>· cached</span>}
      {provenance.fallbackFrom?.length ? <span className="text-amber-400">· fallback</span> : null}
      <span>· {ago(provenance.fetchedAt)}</span>
    </span>
  );
}
