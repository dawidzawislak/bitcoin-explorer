"use client";

import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { ArrowLeftRight, Clock, Dice5, Landmark, Loader2, Pickaxe, Server, Shuffle, Store, Tag, Wallet } from "lucide-react";
import { ENTITY_CATEGORY_STYLE } from "@/domain/cluster-colors";
import type { EntityCategory } from "@/domain/models";
import { btc, shortAddr, shortTxid } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AddressNodeData, TxNodeData } from "../render-model";

type Flags = { highlighted: boolean; dimmed: boolean };
export type AddressFlowNode = Node<AddressNodeData & Flags, "address">;
export type TxFlowNode = Node<TxNodeData & Flags, "tx">;

const ICONS: Record<EntityCategory, typeof Tag> = {
  exchange: Landmark,
  service: Server,
  mining_pool: Pickaxe,
  known_wallet: Wallet,
  mixer: Shuffle,
  gambling: Dice5,
  marketplace: Store,
  other: Tag,
};

export function EntityIcon({ category, className }: { category: EntityCategory; className?: string }) {
  const Icon = ICONS[category];
  return <Icon className={className} style={{ color: ENTITY_CATEGORY_STYLE[category].color }} aria-label={ENTITY_CATEGORY_STYLE[category].label} />;
}

export function AddressNodeView({ data, selected }: NodeProps<AddressFlowNode>) {
  const label = data.labels[0];
  return (
    <div
      className={cn(
        "relative w-[220px] rounded-lg border bg-card/95 px-3 py-2 text-xs shadow-md transition-opacity",
        selected && "ring-2 ring-primary",
        data.highlighted && "ring-2 ring-amber-400",
        data.dimmed && "opacity-25",
      )}
      style={{ borderColor: data.color, borderLeftWidth: 6 }}
      data-testid="address-node"
      data-address={data.address}
      data-highlighted={data.highlighted || undefined}
      data-dimmed={data.dimmed || undefined}
      data-cluster={data.clusterId ?? undefined}
      data-trace-role={data.traceRole ?? undefined}
    >
      {data.traceRole && (
        <span
          className={cn(
            "absolute -top-2 right-2 rounded px-1 text-[9px] font-semibold uppercase",
            data.traceRole === "source" && "bg-sky-500 text-white",
            data.traceRole === "target" && "bg-amber-400 text-black",
            data.traceRole === "terminal" && "bg-red-500 text-white",
          )}
          title={data.traceRole === "terminal" ? "Trace stopped here (stop-category entity)" : `Trace ${data.traceRole}`}
        >
          {data.traceRole === "terminal" ? "stop" : data.traceRole}
        </span>
      )}
      <Handle type="target" position={Position.Left} className="!bg-muted-foreground" />
      <div className="flex items-center gap-1.5">
        {label && <EntityIcon category={label.category} className="size-3.5 shrink-0" />}
        <span className="truncate font-mono text-[11px] text-foreground" title={data.address}>
          {shortAddr(data.address, 10, 8)}
        </span>
        {data.exploring && <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-primary" aria-label="Exploring" />}
      </div>
      {label && (
        <div className="mt-1 flex items-center gap-1">
          <span className="truncate font-medium" style={{ color: ENTITY_CATEGORY_STYLE[label.category].color }} title={`${label.name} — source: ${label.source}`}>
            {label.name}
          </span>
          {label.verified ? (
            <span className="rounded bg-green-500/15 px-1 text-[9px] uppercase text-green-400" title="Verified by an investigator">verified</span>
          ) : (
            <span className="rounded bg-muted px-1 text-[9px] uppercase text-muted-foreground">unverified</span>
          )}
          {label.source === "user" && <span className="text-[9px] text-muted-foreground">· user</span>}
        </div>
      )}
      <div className="mt-1 flex items-center justify-between text-muted-foreground">
        <span>{data.loaded ? btc(data.balanceSats) : "not loaded"}</span>
        {data.clusterId && (
          <span className="flex items-center gap-1" title={`Cluster ${data.clusterId} (${data.clusterOrigin}) — heuristic, not an identity`}>
            <span className="inline-block size-2 rounded-full" style={{ background: data.color }} />
            <span className="max-w-[90px] truncate">
              {data.clusterOrigin === "locally-inferred" ? "inferred cluster" : (data.clusterLabel ?? `cluster ${shortAddr(data.clusterId.split(":")[1] ?? "", 6, 0)}`)}
            </span>
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="!bg-muted-foreground" />
    </div>
  );
}

export function TxNodeView({ data, selected }: NodeProps<TxFlowNode>) {
  const mempool = data.status === "mempool";
  return (
    <div
      className={cn(
        "w-[150px] rounded-md border border-dashed bg-background/90 px-2 py-1.5 text-[10px] shadow transition-opacity",
        mempool ? "border-amber-500/70" : "border-slate-500/60",
        selected && "ring-2 ring-primary",
        data.highlighted && "ring-2 ring-amber-400",
        data.dimmed && "opacity-25",
      )}
      data-testid="tx-node"
    >
      <Handle type="target" position={Position.Left} className="!bg-muted-foreground" />
      <div className="flex items-center gap-1 font-mono text-foreground">
        <ArrowLeftRight className="size-3" />
        {shortTxid(data.txid)}
      </div>
      <div className="mt-0.5 flex items-center justify-between text-muted-foreground">
        <span>
          {data.inputCount} in · {data.outputCount} out
        </span>
        {mempool ? (
          <span className="flex items-center gap-0.5 text-amber-400">
            <Clock className="size-3" /> mempool
          </span>
        ) : (
          <span>{data.confirmations ?? "?"} conf</span>
        )}
      </div>
      {data.hiddenAddressCount > 0 && (
        <div className="mt-0.5 text-[9px] text-muted-foreground" title="Addresses of this transaction not shown on the graph — see transaction details">
          +{data.hiddenAddressCount} not on graph
        </div>
      )}
      <Handle type="source" position={Position.Right} className="!bg-muted-foreground" />
    </div>
  );
}

export const nodeTypes = { address: AddressNodeView, tx: TxNodeView };
