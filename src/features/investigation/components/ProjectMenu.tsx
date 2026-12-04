"use client";

import { FolderOpen, FolderPlus, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InvestigationFileError, parseInvestigationFile, toInvestigationFile } from "@/features/export/investigation-file";
import { api, ApiClientError, type ProjectSummary, type SnapshotSummary } from "@/lib/api-client";
import { ago, dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useInvestigation } from "../store";

const errorText = (e: unknown) =>
  e instanceof ApiClientError && e.code === "persistence_disabled"
    ? "Projects need PostgreSQL: set DATABASE_URL in .env.local, run `pnpm db:migrate` and restart the server."
    : (e as Error).message;

const defaultSnapshotName = () => `Snapshot ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Saves the current graph as a snapshot of `projectId`. */
async function saveSnapshot(projectId: string, projectName: string, name: string) {
  const state = toInvestigationFile(useInvestigation.getState());
  const { snapshot } = await api.saveSnapshot(projectId, name, state);
  useInvestigation.getState().setCurrentProject({ id: projectId, name: projectName }, { id: snapshot.id, name: snapshot.name, at: snapshot.createdAt });
  toast.success(`Snapshot saved to “${projectName}”`, { description: `${snapshot.name} · ${snapshot.addressCount} addresses, ${snapshot.transactionCount} transactions` });
}

function SaveDialog({ onClose }: { onClose(): void }) {
  const project = useInvestigation((s) => s.currentProject)!;
  const [name, setName] = useState(defaultSnapshotName);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="save-snapshot-dialog">
        <DialogHeader>
          <DialogTitle>Save snapshot</DialogTitle>
          <DialogDescription>
            Saves the whole investigation — graph, node positions, address and transaction data with provenance, labels and trace results — to “{project.name}”.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="snap-name" className="text-xs">
            Snapshot name
          </Label>
          <Input id="snap-name" value={name} onChange={(e) => setName(e.target.value)} className="text-sm" autoFocus />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await saveSnapshot(project.id, project.name, name.trim());
                onClose();
              } catch (e) {
                toast.error("Could not save snapshot", { description: errorText(e) });
              } finally {
                setBusy(false);
              }
            }}
          >
            <Save /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewProjectDialog({ onClose }: { onClose(): void }) {
  const graphEmpty = useInvestigation((s) => s.graphAddresses.length === 0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saveNow, setSaveNow] = useState(!graphEmpty);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="new-project-dialog">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Projects group snapshots of an investigation. They are stored in PostgreSQL.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <div className="space-y-1">
            <Label htmlFor="proj-name" className="text-xs">
              Name
            </Label>
            <Input id="proj-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Case 42 – exchange theft" autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="proj-desc" className="text-xs">
              Description (optional)
            </Label>
            <Input id="proj-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" className="accent-primary" checked={saveNow} disabled={graphEmpty} onChange={(e) => setSaveNow(e.target.checked)} />
            Save the current graph as the first snapshot
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const { project } = await api.createProject(name.trim(), description.trim() || undefined);
                useInvestigation.getState().setCurrentProject({ id: project.id, name: project.name }, null);
                if (saveNow) await saveSnapshot(project.id, project.name, defaultSnapshotName());
                else toast.success(`Project “${project.name}” created`);
                onClose();
              } catch (e) {
                toast.error("Could not create project", { description: errorText(e) });
              } finally {
                setBusy(false);
              }
            }}
          >
            <FolderPlus /> Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OpenDialog({ onClose }: { onClose(): void }) {
  const current = useInvestigation((s) => s.currentProject);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(current?.id ?? null);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(() => {
    api
      .listProjects()
      .then((r) => {
        setProjects(r.projects);
        setSelected((cur) => cur ?? r.projects[0]?.id ?? null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  useEffect(loadProjects, [loadProjects]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    api
      .getProject(selected)
      .then((r) => !cancelled && setSnapshots(r.project.snapshots))
      .catch((e) => !cancelled && setError(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const project = projects?.find((p) => p.id === selected) ?? null;

  async function open(snap: SnapshotSummary) {
    if (!project) return;
    try {
      const r = await api.getSnapshot(project.id, snap.id);
      const file = parseInvestigationFile(JSON.stringify(r.state));
      const s = useInvestigation.getState();
      s.loadInvestigation(file);
      s.setCurrentProject({ id: project.id, name: project.name }, { id: snap.id, name: snap.name, at: snap.createdAt });
      toast.success(`Opened “${snap.name}”`, { description: `${project.name} · data as fetched ${dateTime(snap.createdAt)}` });
      onClose();
    } catch (e) {
      toast.error("Could not open snapshot", { description: e instanceof InvestigationFileError ? e.message : errorText(e) });
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-testid="open-project-dialog">
        <DialogHeader>
          <DialogTitle>Open project</DialogTitle>
          <DialogDescription>Opening a snapshot replaces the current graph. Data is shown as it was when saved (see provenance), no providers are queried.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !projects ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : projects.length === 0 ? (
          <p className="text-sm text-muted-foreground">No projects yet. Create one with “New project…”.</p>
        ) : (
          <div className="grid max-h-[60dvh] grid-cols-[1fr_1.4fr] gap-3">
            <ul className="space-y-0.5 overflow-y-auto" data-testid="project-list">
              {projects.map((p) => (
                <li key={p.id}>
                  <button
                    className={cn("w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted", selected === p.id && "bg-muted")}
                    onClick={() => {
                      setSnapshots(null);
                      setSelected(p.id);
                    }}
                  >
                    <div className="font-medium">{p.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {p.snapshotCount} snapshot{p.snapshotCount === 1 ? "" : "s"} · updated {ago(p.updatedAt)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="overflow-y-auto border-l border-border pl-3">
              {project && (
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{project.name}</div>
                    {project.description && <div className="text-xs text-muted-foreground">{project.description}</div>}
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-red-400"
                    onClick={async () => {
                      if (!window.confirm(`Delete project “${project.name}” and all its snapshots?`)) return;
                      try {
                        await api.deleteProject(project.id);
                        if (useInvestigation.getState().currentProject?.id === project.id) useInvestigation.getState().setCurrentProject(null, null);
                        setSelected(null);
                        setSnapshots(null);
                        loadProjects();
                      } catch (e) {
                        toast.error("Delete failed", { description: errorText(e) });
                      }
                    }}
                  >
                    <Trash2 /> Delete project
                  </Button>
                </div>
              )}
              {project && !snapshots && <p className="text-xs text-muted-foreground">Loading snapshots…</p>}
              {snapshots?.length === 0 && <p className="text-xs text-muted-foreground">No snapshots in this project yet.</p>}
              <ul className="space-y-1" data-testid="snapshot-list">
                {snapshots?.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 rounded border border-border px-2 py-1.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate font-medium">
                        {s.name}
                        {s.isAutosave && <span className="rounded bg-primary/15 px-1 text-[9px] uppercase text-primary">auto</span>}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {dateTime(s.createdAt)} · {s.addressCount} addresses · {s.transactionCount} tx
                      </div>
                    </div>
                    <Button size="xs" onClick={() => open(s)}>
                      Open
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Delete snapshot ${s.name}`}
                      onClick={async () => {
                        if (!project) return;
                        try {
                          await api.deleteSnapshot(project.id, s.id);
                          setSnapshots((cur) => cur?.filter((x) => x.id !== s.id) ?? null);
                          loadProjects();
                        } catch (e) {
                          toast.error("Delete failed", { description: errorText(e) });
                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ProjectMenu() {
  const project = useInvestigation((s) => s.currentProject);
  const lastSnapshot = useInvestigation((s) => s.lastSnapshot);
  const graphEmpty = useInvestigation((s) => s.graphAddresses.length === 0);
  const [dialog, setDialog] = useState<"save" | "open" | "new" | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" data-testid="project-menu" />}>
          <FolderOpen />
          <span className="max-w-48 truncate">{project ? project.name : "No project"}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              {project ? (lastSnapshot ? `Last snapshot: ${lastSnapshot.name} (${ago(lastSnapshot.at)})` : "No snapshot saved yet") : "Not saved to a project"}
            </DropdownMenuLabel>
            <DropdownMenuItem disabled={!project || graphEmpty} onClick={() => setDialog("save")}>
              <Save /> Save snapshot…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setDialog("open")}>
            <FolderOpen /> Open project…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setDialog("new")}>
            <FolderPlus /> New project…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "save" && <SaveDialog onClose={() => setDialog(null)} />}
      {dialog === "open" && <OpenDialog onClose={() => setDialog(null)} />}
      {dialog === "new" && <NewProjectDialog onClose={() => setDialog(null)} />}
    </>
  );
}
