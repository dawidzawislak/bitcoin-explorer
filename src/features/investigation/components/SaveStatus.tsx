"use client";

import { CloudAlert, CloudCheck, HardDrive, Loader2 } from "lucide-react";
import { ago } from "@/lib/format";
import { useInvestigation } from "../store";

/** Small autosave indicator for the header. */
export function SaveStatus() {
  const status = useInvestigation((s) => s.saveStatus);
  const project = useInvestigation((s) => s.currentProject);
  const empty = useInvestigation((s) => s.graphAddresses.length === 0);
  if (empty && !status.localAt) return null;
  let icon = <HardDrive className="size-3.5" />;
  let text = status.localAt ? `Draft saved locally ${ago(status.localAt)}` : "Not saved yet";
  let title = "Your work is kept in this browser and restored after a refresh.";
  if (status.draftTooLarge) {
    icon = <CloudAlert className="size-3.5 text-amber-400" />;
    text = project ? "Too large for local draft" : "Too large for local draft — save to a project";
    title = "The investigation exceeds the browser storage quota; only the project autosave protects it.";
  }
  if (project) {
    if (status.serverPending) {
      icon = <Loader2 className="size-3.5 animate-spin" />;
      text = `Autosaving to “${project.name}”…`;
    } else if (status.error) {
      icon = <CloudAlert className="size-3.5 text-red-400" />;
      text = "Project autosave failed";
      title = status.error;
    } else if (status.serverAt) {
      icon = <CloudCheck className="size-3.5 text-green-400" />;
      text = `Autosaved to project ${ago(status.serverAt)}`;
    }
  }
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted-foreground" title={title} data-testid="save-status">
      {icon}
      {text}
    </span>
  );
}
