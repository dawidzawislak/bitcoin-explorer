"use client";

/**
 * Session persistence so a page refresh never loses work:
 * - a local draft (full investigation file) in localStorage, written ~1.5 s after changes;
 * - when a project is selected, the project's server-side "Autosave" snapshot, ~8 s after changes.
 * On load, the local draft (freshest in this browser) is restored; without one, the current
 * project's autosave snapshot is fetched.
 */
import { useEffect } from "react";
import { toast } from "sonner";
import { type InvestigationFileV1, parseInvestigationFile, toInvestigationFile } from "@/features/export/investigation-file";
import { api } from "@/lib/api-client";
import { type InvestigationState, useInvestigation } from "./store";

export const SESSION_KEY = "bfe:session:v1";
const LOCAL_DELAY_MS = 1_500;
const SERVER_DELAY_MS = 8_000;

interface Session {
  v: 1;
  project: { id: string; name: string } | null;
  lastSnapshot: InvestigationState["lastSnapshot"];
  autoLayout: boolean;
  draft: InvestigationFileV1 | null;
  savedAt: number;
}

export function readSession(storage: Storage = localStorage): Session | null {
  try {
    const raw = storage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (s?.v !== 1) return null;
    // The draft is untrusted input (another tab, older version, manual edits): validate it.
    let draft: InvestigationFileV1 | null = null;
    if (s.draft) {
      try {
        draft = parseInvestigationFile(JSON.stringify(s.draft));
      } catch {
        draft = null;
      }
    }
    return { ...s, draft };
  } catch {
    return null;
  }
}

/** Writes the session; if the draft exceeds the storage quota, keeps the session without it. */
export function writeSession(state: InvestigationState, storage: Storage = localStorage): { draftStored: boolean } {
  const base = { v: 1 as const, project: state.currentProject, lastSnapshot: state.lastSnapshot, autoLayout: state.autoLayout, savedAt: Math.floor(Date.now() / 1000) };
  const draft = state.graphAddresses.length ? toInvestigationFile(state) : null;
  try {
    storage.setItem(SESSION_KEY, JSON.stringify({ ...base, draft }));
    return { draftStored: true };
  } catch {
    try {
      storage.setItem(SESSION_KEY, JSON.stringify({ ...base, draft: null }));
    } catch {
      /* storage unavailable */
    }
    return { draftStored: draft === null };
  }
}

export function clearSessionDraft() {
  const s = useInvestigation.getState();
  s.reset();
  writeSession(useInvestigation.getState());
}

/** Slices whose change means "the investigation changed" (selection, hover etc. are ignored). */
const persisted = (s: InvestigationState) =>
  [s.addresses, s.graphAddresses, s.transactions, s.positions, s.traces, s.explorations, s.viewMode, s.colorMode, s.hiddenClusters, s.hiddenCategories, s.currentProject, s.autoLayout] as const;

/** Restore runs exactly once per page load (effects may mount twice in development). */
let restoring: Promise<void> | null = null;
const restoreOnce = () => (restoring ??= restore());

async function restore() {
  const session = readSession();
  if (!session) return;
  const s = useInvestigation.getState();
  if (session.draft && session.draft.graph.addresses.length > 0) {
    s.loadInvestigation(session.draft);
    s.setAutoLayout(session.autoLayout);
    s.setCurrentProject(session.project, session.lastSnapshot);
    toast.info("Restored your previous session", {
      description: `${session.draft.graph.addresses.length} addresses${session.project ? ` · project “${session.project.name}”` : ""}`,
      action: { label: "Start fresh", onClick: clearSessionDraft },
    });
    return;
  }
  if (!session.project) return;
  s.setCurrentProject(session.project, session.lastSnapshot);
  // No local draft (e.g. too large for localStorage): fall back to the project's autosave.
  try {
    const { project } = await api.getProject(session.project.id);
    const auto = project.snapshots.find((x) => x.isAutosave);
    if (!auto) return;
    const r = await api.getSnapshot(project.id, auto.id);
    s.loadInvestigation(parseInvestigationFile(JSON.stringify(r.state)));
    s.setAutoLayout(session.autoLayout);
    toast.info(`Restored autosave of “${project.name}”`);
  } catch {
    // Project deleted or database unavailable: keep an empty graph, forget the project.
    s.setCurrentProject(null, null);
  }
}

/** Mount once at the app root. */
export function useAutosave() {
  useEffect(() => {
    let localTimer: ReturnType<typeof setTimeout> | undefined;
    let serverTimer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    let disposed = false;

    const saveLocal = () => {
      localTimer = undefined;
      const { draftStored } = writeSession(useInvestigation.getState());
      useInvestigation.getState().setSaveStatus({ localAt: Math.floor(Date.now() / 1000), draftTooLarge: !draftStored });
    };
    const saveServer = async () => {
      const st = useInvestigation.getState();
      if (!st.currentProject || st.graphAddresses.length === 0) return;
      st.setSaveStatus({ serverPending: true });
      try {
        await api.autosave(st.currentProject.id, toInvestigationFile(st));
        useInvestigation.getState().setSaveStatus({ serverAt: Math.floor(Date.now() / 1000), serverPending: false, error: null });
      } catch (e) {
        useInvestigation.getState().setSaveStatus({ serverPending: false, error: (e as Error).message });
      }
    };

    void restoreOnce().finally(() => {
      if (disposed) return;
      unsubscribe = useInvestigation.subscribe((state, prev) => {
        const a = persisted(state);
        const b = persisted(prev);
        if (a.every((v, i) => v === b[i])) return;
        clearTimeout(localTimer);
        localTimer = setTimeout(saveLocal, LOCAL_DELAY_MS);
        clearTimeout(serverTimer);
        serverTimer = setTimeout(saveServer, SERVER_DELAY_MS);
      });
    });

    // Flush a PENDING local save when the tab is hidden/closed (no-op if nothing changed).
    const flush = () => {
      if (localTimer !== undefined) {
        clearTimeout(localTimer);
        saveLocal();
      }
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      clearTimeout(localTimer);
      clearTimeout(serverTimer);
    };
  }, []);
}
