"use client";

import { Download, FileImage, FileJson, FileSpreadsheet, FileText, ImageIcon, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { addressesCsv, tracePathsCsv, transactionIoCsv, transactionsCsv } from "@/features/export/csv";
import { exportGraph, type GraphExportResult, type GraphImageFormat } from "@/features/export/graph-image";
import { InvestigationFileError, parseInvestigationFile, toInvestigationFile } from "@/features/export/investigation-file";
import { downloadBlob, downloadFile, timestampedName } from "@/lib/download";
import { useInvestigation } from "../store";

const current = () => toInvestigationFile(useInvestigation.getState());

export function ExportMenu({
  exporter,
}: {
  exporter: ((format: GraphImageFormat) => Promise<GraphExportResult>) | null;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const empty = useInvestigation((s) => s.graphAddresses.length === 0);
  const hasTraces = useInvestigation((s) => s.traces.some((t) => t.result && t.result.paths.length > 0));
  const [exporting, setExporting] = useState(false);

  const csv = (name: string, make: (f: ReturnType<typeof current>) => string) => () =>
    downloadFile(timestampedName(name, "csv"), make(current()), "text/csv;charset=utf-8");

  async function onImport(file: File) {
    try {
      const parsed = parseInvestigationFile(await file.text());
      useInvestigation.getState().loadInvestigation(parsed);
      toast.success("Investigation imported", {
        description: `${parsed.graph.addresses.length} addresses, ${parsed.graph.txids.length} transactions, exported ${parsed.exportedAt}`,
      });
    } catch (e) {
      toast.error("Import failed", { description: e instanceof InvestigationFileError ? e.message : String(e) });
    }
  }

  async function onGraphExport(format: GraphImageFormat) {
    setExporting(true);
    try {
      const result = exporter ? await exporter(format) : await exportGraph(format);
      const filename = timestampedName("graph", format);
      downloadBlob(filename, result.blob);
      toast.success("Graph exported", { description: filename });
    } catch (error) {
      toast.error("Graph export failed", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" data-testid="export-menu" />}>
          <Download /> Export
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Export current graph</DropdownMenuLabel>
            <DropdownMenuItem disabled={empty || exporting} onClick={() => void onGraphExport("png")}>
              <ImageIcon /> Graph as PNG
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty || exporting} onClick={() => void onGraphExport("pdf")}>
              <FileText /> Graph as PDF
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty || exporting} onClick={() => void onGraphExport("svg")}>
              <FileImage /> Graph as SVG
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty || exporting} onClick={() => void onGraphExport("jpeg")}>
              <ImageIcon /> Graph as JPEG
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onClick={() => downloadFile(timestampedName("investigation", "json"), JSON.stringify(current(), null, 2), "application/json")}>
              <FileJson /> Investigation (JSON, re-importable)
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onClick={csv("addresses", (f) => addressesCsv(f, useInvestigation.getState().traceRoles))}>
              <FileSpreadsheet /> Addresses (CSV)
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onClick={csv("transactions", transactionsCsv)}>
              <FileSpreadsheet /> Transactions (CSV)
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onClick={csv("transaction-io", transactionIoCsv)}>
              <FileSpreadsheet /> Inputs &amp; outputs (CSV)
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!hasTraces} onClick={csv("trace-paths", tracePathsCsv)}>
              <FileSpreadsheet /> Trace paths (CSV)
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} data-testid="import-button" title="Import an investigation JSON file (replaces the current graph)">
        <Upload /> Import
      </Button>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="hidden"
        data-testid="import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onImport(f);
          e.target.value = "";
        }}
      />
    </>
  );
}
