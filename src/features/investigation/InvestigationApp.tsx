"use client";

import { useCallback, useState } from "react";
import type { GraphExportResult, GraphImageFormat } from "@/features/export/graph-image";
import { BottomPanel } from "./components/BottomPanel";
import { ExportMenu } from "./components/ExportMenu";
import { ProjectMenu } from "./components/ProjectMenu";
import { SaveStatus } from "./components/SaveStatus";
import { useAutosave } from "./autosave";
import { GraphCanvas } from "./components/GraphCanvas";
import { Sidebar } from "./components/Sidebar";

export function InvestigationApp({ dataMode }: { dataMode: "mock" | "live" | "mixed" }) {
  const [search, setSearch] = useState("");
  const [graphExporter, setGraphExporter] = useState<((format: GraphImageFormat) => Promise<GraphExportResult>) | null>(null);
  const registerGraphExporter = useCallback(
    (exporter: (format: GraphImageFormat) => Promise<GraphExportResult>) => setGraphExporter(() => exporter),
    [],
  );
  useAutosave();
  // Fixed full-viewport app: `relative overflow-hidden` makes the root the containing block for any
  // absolutely positioned descendant (e.g. sr-only text), so nothing can grow or scroll the document.
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4">
        <span className="font-semibold tracking-tight">Bitcoin Flow Explorer</span>
        <span
          className={
            dataMode === "live"
              ? "rounded bg-green-500/15 px-2 py-0.5 text-[11px] text-green-400"
              : "rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-400"
          }
          data-testid="data-mode"
          title={dataMode === "live" ? "Live providers" : "Fixture data from the mock provider is enabled — not real blockchain data"}
        >
          {dataMode === "mock" ? "MOCK DATA" : dataMode === "mixed" ? "LIVE + MOCK FALLBACK" : "LIVE"}
        </span>
        <span className="ml-auto text-[11px] text-muted-foreground">Facts are provider-reported; clusters & labels are heuristics.</span>
        <SaveStatus />
        <ProjectMenu />
        <ExportMenu exporter={graphExporter} />
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar search={search} onSearch={setSearch} />
        <main className="flex min-w-0 flex-1 flex-col">
          <GraphCanvas
            search={search}
            onExportGraphReady={registerGraphExporter}
          />
          <BottomPanel />
        </main>
      </div>
    </div>
  );
}
