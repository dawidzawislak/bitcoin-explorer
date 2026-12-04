"use client";

import { BadgeCheck, Plus, ShieldOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ENTITY_CATEGORY_STYLE } from "@/domain/cluster-colors";
import { ENTITY_CATEGORIES, type EntityCategory } from "@/domain/models";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EntityIcon } from "@/features/graph/react-flow/nodes";
import { api, type WireAddressDetails } from "@/lib/api-client";
import { dateTime } from "@/lib/format";
import { loadAddressDetails } from "../actions";

type WireLabel = WireAddressDetails["labels"][number];

const selectCls = "h-7 rounded-md border border-input bg-transparent px-1.5 text-xs dark:bg-input/30";

async function mutate(address: string, fn: () => Promise<{ persistent?: boolean } | unknown>, success: string) {
  try {
    const r = (await fn()) as { persistent?: boolean };
    await loadAddressDetails(address);
    toast.success(success, r?.persistent === false ? { description: "No database configured — stored in server memory only (lost on restart)." } : undefined);
  } catch (e) {
    toast.error("Label update failed", { description: (e as Error).message });
  }
}

function LabelRow({ address, label }: { address: string; label: WireLabel }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(label.note ?? "");
  const verified = label.verifiedAt !== null;
  return (
    <div className="mb-2 rounded border border-border p-2 text-xs" data-testid="label-row" data-label={label.name}>
      <div className="flex items-start gap-2">
        <EntityIcon category={label.category} className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{label.name}</span>
            {verified ? (
              <Badge className="bg-green-600/80 text-[10px]">
                <BadgeCheck /> verified {dateTime(label.verifiedAt)}
                {label.verifiedBy ? ` by ${label.verifiedBy}` : ""}
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[10px]">unverified</Badge>
            )}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {ENTITY_CATEGORY_STYLE[label.category].label}
            {label.source !== "user" && " (category inferred)"} · source {label.source === "user" ? "investigator" : label.source} · confidence{" "}
            {Math.round(label.confidence * 100)}%
          </div>
          {label.note && !noteOpen && <div className="mt-1 text-[11px] italic text-muted-foreground">“{label.note}”</div>}
        </div>
        <div className="flex shrink-0 gap-1">
          {verified ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => mutate(address, () => api.verifyLabel(address, { source: label.source, name: label.name, verified: false, note: label.note ?? undefined }), "Verification removed")}
            >
              <ShieldOff /> Unverify
            </Button>
          ) : (
            <Button size="xs" variant="outline" onClick={() => setNoteOpen((o) => !o)}>
              <BadgeCheck /> Verify…
            </Button>
          )}
          {label.source === "user" && (
            <Button size="icon-xs" variant="ghost" aria-label={`Remove label ${label.name}`} onClick={() => mutate(address, () => api.removeLabel(address, label.name), "Label removed")}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>
      {noteOpen && (
        <form
          className="mt-2 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            setNoteOpen(false);
            void mutate(address, () => api.verifyLabel(address, { source: label.source, name: label.name, verified: true, note: note.trim() || undefined }), "Label verified");
          }}
        >
          <Input className="h-7 text-xs" placeholder="Evidence / note (e.g. exchange subpoena response #123)" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          <Button size="xs" type="submit">Confirm</Button>
        </form>
      )}
    </div>
  );
}

function AddLabelForm({ address }: { address: string }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<EntityCategory>("known_wallet");
  const [note, setNote] = useState("");
  const [verified, setVerified] = useState(false);
  return (
    <form
      className="mt-2 space-y-1 rounded border border-dashed border-border p-2"
      data-testid="add-label-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void mutate(address, () => api.addLabel(address, { name: name.trim(), category, note: note.trim() || undefined, verified }), "Label added").then(() => {
          setName("");
          setNote("");
          setVerified(false);
        });
      }}
    >
      <div className="flex gap-1">
        <Input className="h-7 text-xs" aria-label="Label name" placeholder="Label (e.g. Case 42 – suspect wallet)" value={name} onChange={(e) => setName(e.target.value)} />
        <select className={selectCls} aria-label="Label category" value={category} onChange={(e) => setCategory(e.target.value as EntityCategory)}>
          {ENTITY_CATEGORIES.map((c) => (
            <option key={c} value={c} className="bg-popover">
              {ENTITY_CATEGORY_STYLE[c].label}
            </option>
          ))}
        </select>
      </div>
      <Input className="h-7 text-xs" aria-label="Label note" placeholder="Note / evidence (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-1.5 text-[11px]">
          <input type="checkbox" className="accent-primary" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
          I have evidence — mark verified
        </label>
        <Button size="xs" type="submit" disabled={!name.trim()}>
          <Plus /> Add label
        </Button>
      </div>
    </form>
  );
}

export function LabelManager({ address, labels }: { address: string; labels: WireLabel[] }) {
  return (
    <div data-testid="label-manager">
      {labels.length === 0 && <p className="text-xs text-muted-foreground">No labels reported or added.</p>}
      {labels.map((l) => (
        <LabelRow key={`${l.source}|${l.name}|${l.verifiedAt ?? ""}`} address={address} label={l} />
      ))}
      <AddLabelForm address={address} />
    </div>
  );
}
