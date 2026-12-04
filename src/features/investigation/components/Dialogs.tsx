"use client";

import { useMemo, useState } from "react";
import type { ExploreDirection } from "@/domain/explore";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { shortAddr } from "@/lib/format";
import { exploreAddress, findPathInGraph } from "../actions";
import { useInvestigation } from "../store";
import { ExploreFiltersForm } from "./ExploreFiltersForm";

export function ExploreDialog({ address, onClose }: { address: string; onClose(): void }) {
  const defaults = useInvestigation((s) => s.exploreFilters);
  const [filters, setFilters] = useState(defaults);
  const [direction, setDirection] = useState<ExploreDirection>("both");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="explore-dialog">
        <DialogHeader>
          <DialogTitle>Explore address</DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">{address}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Direction">
          {(["incoming", "outgoing", "both"] as const).map((d) => (
            <Button key={d} size="sm" variant={direction === d ? "default" : "outline"} aria-pressed={direction === d} onClick={() => setDirection(d)}>
              {d === "both" ? "Both" : d === "incoming" ? "Incoming" : "Outgoing"}
            </Button>
          ))}
        </div>
        <ExploreFiltersForm idPrefix="dlg" value={filters} onChange={(p) => setFilters((f) => ({ ...f, ...p }))} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => useInvestigation.getState().setExploreFilters(filters)}>
            Save as default
          </Button>
          <Button
            onClick={() => {
              onClose();
              void exploreAddress(address, direction, filters);
            }}
          >
            Explore
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PathDialog({ from, onClose }: { from: string; onClose(): void }) {
  const graphAddresses = useInvestigation((s) => s.graphAddresses);
  const addresses = useInvestigation((s) => s.addresses);
  const [q, setQ] = useState("");
  const candidates = useMemo(
    () =>
      graphAddresses
        .filter((a) => a !== from)
        .map((a) => ({ address: a, label: addresses[a]?.labels[0]?.name ?? addresses[a]?.clusters[0]?.cluster.label ?? null }))
        .filter((c) => !q || c.address.toLowerCase().includes(q.toLowerCase()) || c.label?.toLowerCase().includes(q.toLowerCase())),
    [graphAddresses, addresses, from, q],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="path-dialog">
        <DialogHeader>
          <DialogTitle>Find path to another address</DialogTitle>
          <DialogDescription>
            Searches the transactions already loaded in the graph (shortest chain, input → output direction). Use exploration to load more history.
          </DialogDescription>
        </DialogHeader>
        <Input placeholder="Filter addresses or labels" value={q} onChange={(e) => setQ(e.target.value)} className="text-xs" autoFocus />
        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
          {candidates.length === 0 && <li className="p-2 text-xs text-muted-foreground">No other addresses on the graph.</li>}
          {candidates.map((c) => (
            <li key={c.address}>
              <button
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                onClick={() => {
                  findPathInGraph(from, c.address);
                  onClose();
                }}
              >
                <span className="font-mono">{shortAddr(c.address, 12, 8)}</span>
                {c.label && <span className="truncate text-muted-foreground">{c.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
