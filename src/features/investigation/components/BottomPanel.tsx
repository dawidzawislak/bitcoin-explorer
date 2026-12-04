"use client";

import { AlertTriangle, ExternalLink, Info, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { clusterColor } from "@/domain/cluster-colors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { computeClusterView } from "@/features/graph/cluster-view";
import { api, type ProvidersHealthResponse, type WireClusterAddresses, type WireTransaction, type WireTxPage, type WireTxResponse } from "@/lib/api-client";
import { ago, btc, dateTime, shortAddr, shortTxid } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addAddress, addAddressesToGraph, addrNodeId, addTransactionToGraph, loadAddressDetails, txNodeId } from "../actions";
import { type BottomTab, useInvestigation } from "../store";
import { LabelManager } from "./LabelManager";
import { TracePanel } from "./TracePanel";
import { ProvenanceBadge } from "./ProvenanceBadge";

export const EXTERNAL_EXPLORER = {
  address: (a: string) => `https://mempool.space/address/${a}`,
  tx: (t: string) => `https://mempool.space/tx/${t}`,
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/50 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-mono">{children}</span>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="p-4 text-xs text-muted-foreground">{children}</p>;
}

/** The focused address (last selected address node). */
function useSelectedAddress(): string | null {
  return useInvestigation((s) => s.focusedAddress);
}

// ---------------------------------------------------------------------------

function AddressTab() {
  const address = useSelectedAddress();
  const details = useInvestigation((s) => (address ? s.addresses[address] : undefined));
  useEffect(() => {
    if (address && (!details || details.partial)) void loadAddressDetails(address);
  }, [address, details]);

  if (!address) return <Empty>Select an address node to see its details.</Empty>;
  if (!details) return <Empty>Loading {address}…</Empty>;
  const n = details.node;
  return (
    <div className="grid gap-4 p-4 lg:grid-cols-3" data-testid="address-details">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <span className="break-all font-mono text-xs">{address}</span>
          <a href={EXTERNAL_EXPLORER.address(address)} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label="Open in external explorer">
            <ExternalLink className="size-3.5" />
          </a>
        </div>
        <Row label="Balance">{btc(n.balanceSats)}</Row>
        <Row label="Total received">{btc(n.totalReceivedSats)}</Row>
        <Row label="Total sent">{btc(n.totalSentSats)}</Row>
        <Row label="Unconfirmed Δ">{btc(n.mempoolBalanceDeltaSats)}</Row>
        <Row label="Transactions">{n.txCount ?? "—"}</Row>
        <Row label="First seen">{dateTime(n.firstSeenAt)}</Row>
        <Row label="Last seen">{dateTime(n.lastSeenAt)}</Row>
        <div className="mt-2">
          <ProvenanceBadge provenance={details.info?.provenance} />
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-xs font-semibold">Clusters</h3>
        {details.clusters.length === 0 && <p className="text-xs text-muted-foreground">No cluster reported by any configured provider.</p>}
        {details.clusters.map((c) => (
          <div key={c.cluster.id} className="mb-2 rounded border border-border p-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="inline-block size-3 rounded-full" style={{ background: clusterColor(c.cluster.id) }} />
              <span className="font-medium">{c.cluster.label ?? "Unlabelled cluster"}</span>
              <Badge variant="outline" className="text-[10px]">
                {c.cluster.origin}
              </Badge>
            </div>
            <div className="mt-1 font-mono text-[10px] text-muted-foreground">{c.cluster.id}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Heuristic: {c.cluster.heuristic ?? "unknown"} · confidence {Math.round(c.cluster.confidence * 100)}%
              {c.cluster.addressCount !== null && <> · {c.cluster.addressCount.toLocaleString()} addresses</>}
            </div>
            <div className="mt-1">
              <ProvenanceBadge provenance={c.provenance} />
            </div>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-2 text-xs font-semibold">Labels</h3>
        <LabelManager address={address} labels={details.labels} />
        {details.gaps.length > 0 && (
          <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200" data-testid="data-gaps">
            <div className="flex items-center gap-1 font-medium">
              <AlertTriangle className="size-3.5" /> Incomplete data
            </div>
            {details.gaps.map((g) => (
              <div key={g.capability}>
                {g.capability}: {g.reason} {g.attempts.length > 0 && `(${g.attempts.map((a) => `${a.provider}:${a.errorKind ?? a.outcome}`).join(", ")})`}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function netFor(tx: WireTransaction, address: string): bigint | null {
  let net = 0n;
  for (const i of tx.inputs) {
    if (i.address !== address) continue;
    if (i.valueSats === null) return null;
    net -= BigInt(i.valueSats);
  }
  for (const o of tx.outputs) if (o.address === address) net += BigInt(o.valueSats);
  return net;
}

function TransactionsTab() {
  const address = useSelectedAddress();
  if (!address) return <Empty>Select an address node to list its transactions.</Empty>;
  // Keyed by address: switching address remounts the list with fresh state.
  return <AddressTxList key={address} address={address} />;
}

function AddressTxList({ address }: { address: string }) {
  const onGraph = useInvestigation((s) => s.transactions);
  const [pages, setPages] = useState<WireTxPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getAddressTransactions(address, { limit: 25 })
      .then((page) => !cancelled && setPages([page]))
      .catch((e) => !cancelled && setError((e as Error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [address]);

  async function loadMore(cursor: string) {
    setLoading(true);
    setError(null);
    try {
      const page = await api.getAddressTransactions(address, { cursor, limit: 25 });
      setPages((p) => [...p, page]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // Dedupe by txid: if paging switched provider, history restarts and repeats earlier txs.
  const txs = [...new Map(pages.flatMap((p) => p.transactions).map((t) => [t.txid, t])).values()];
  const last = pages.at(-1);
  return (
    <div className="p-2" data-testid="tx-list">
      <div className="flex items-center justify-between px-2 pb-2 text-xs text-muted-foreground">
        <span>
          {txs.length}
          {last?.totalCount !== null && last?.totalCount !== undefined ? ` of ${last.totalCount}` : ""} transactions for{" "}
          <span className="font-mono">{shortAddr(address)}</span>
        </span>
        {last && <ProvenanceBadge provenance={last.provenance} />}
      </div>
      {error && <p className="px-2 text-xs text-destructive">{error}</p>}
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1 font-normal">Time</th>
            <th className="px-2 py-1 font-normal">Txid</th>
            <th className="px-2 py-1 font-normal">Status</th>
            <th className="px-2 py-1 text-right font-normal">Net for address</th>
            <th className="px-2 py-1 font-normal">In/Out</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {txs.map((tx) => {
            const net = netFor(tx, address);
            return (
              <tr key={tx.txid} className="border-t border-border/50 hover:bg-muted/30">
                <td className="px-2 py-1 text-muted-foreground">{tx.timestamp ? dateTime(tx.timestamp) : "unconfirmed"}</td>
                <td className="px-2 py-1 font-mono">
                  <button className="hover:underline" onClick={() => useInvestigation.getState().select({ kind: "tx", id: tx.txid }, "transaction")}>
                    {shortTxid(tx.txid)}
                  </button>
                </td>
                <td className="px-2 py-1">
                  {tx.status === "mempool" ? <Badge variant="outline" className="border-amber-500/60 text-amber-400">mempool</Badge> : <span>{tx.confirmations ?? "?"} conf</span>}
                </td>
                <td className={cn("px-2 py-1 text-right font-mono", net !== null && (net < 0n ? "text-red-400" : "text-green-400"))}>
                  {net === null ? "unknown" : btc(net.toString())}
                </td>
                <td className="px-2 py-1 text-muted-foreground">
                  {tx.inputs.length}/{tx.outputs.length}
                </td>
                <td className="px-2 py-1 text-right">
                  <Button size="xs" variant="outline" disabled={!!onGraph[tx.txid]} onClick={() => addTransactionToGraph(tx.txid, address)}>
                    <Plus /> {onGraph[tx.txid] ? "On graph" : "Graph"}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex justify-center p-2">
        {last?.nextCursor && (
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => loadMore(last.nextCursor!)}>
            Load more
          </Button>
        )}
        {loading && <span className="text-xs text-muted-foreground">Loading…</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function TransactionTab() {
  const txid = useInvestigation((s) => (s.selection?.kind === "tx" ? s.selection.id : s.selection?.kind === "edge" ? s.selection.txids[0] : null));
  if (!txid) return <Empty>Select a transaction (node, edge or list row) to inspect inputs and outputs.</Empty>;
  return <TransactionDetails key={txid} txid={txid} />;
}

function TransactionDetails({ txid }: { txid: string }) {
  const [data, setData] = useState<WireTxResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getTransaction(txid)
      .then((r) => !cancelled && setData(r))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [txid]);

  if (error) return <Empty>{error}</Empty>;
  if (!data) return <Empty>Loading {shortTxid(txid)}…</Empty>;
  const tx = data.transaction;
  const multi = tx.inputs.length > 1 && tx.outputs.length > 1;
  const AddrCell = ({ a }: { a: string | null }) =>
    a ? (
      <button className="font-mono hover:underline" onClick={() => addAddress(a)} title="Add to graph">
        {shortAddr(a, 12, 8)}
      </button>
    ) : (
      <span className="text-muted-foreground">non-standard / OP_RETURN</span>
    );

  return (
    <div className="p-4" data-testid="tx-details">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="break-all font-mono">{tx.txid}</span>
        <a href={EXTERNAL_EXPLORER.tx(tx.txid)} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label="Open in external explorer">
          <ExternalLink className="size-3.5" />
        </a>
        {tx.status === "mempool" ? <Badge variant="outline" className="border-amber-500/60 text-amber-400">mempool — unconfirmed</Badge> : <Badge variant="outline">block {tx.blockHeight} · {tx.confirmations ?? "?"} conf</Badge>}
        {!tx.complete && <Badge variant="destructive">truncated by provider</Badge>}
        <span className="text-muted-foreground">{dateTime(tx.timestamp)}</span>
        <span className="text-muted-foreground">fee {btc(tx.feeSats)}</span>
        <ProvenanceBadge provenance={data.provenance} />
        {!useInvestigation.getState().transactions[tx.txid] && (
          <Button size="xs" variant="outline" onClick={() => addTransactionToGraph(tx.txid)}>
            <Plus /> Add to graph
          </Button>
        )}
      </div>
      {multi && (
        <p className="mb-3 flex items-start gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 p-2 text-[11px] text-sky-200">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          This transaction has {tx.inputs.length} inputs and {tx.outputs.length} outputs. Bitcoin does not record which input funded which output; any per-pair attribution is an analytical heuristic.
        </p>
      )}
      {data.issues.length > 0 && (
        <p className="mb-3 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">Consistency issues: {data.issues.map((i) => i.message).join("; ")}</p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-1 text-xs font-semibold">Inputs ({tx.inputs.length})</h3>
          {tx.inputs.map((i) => (
            <div key={i.index} className="flex items-center justify-between border-b border-border/50 py-1 text-xs">
              <span className="w-6 text-muted-foreground">#{i.index}</span>
              <span className="flex-1">{i.isCoinbase ? <span className="text-yellow-400">coinbase (newly minted)</span> : <AddrCell a={i.address} />}</span>
              <span className="font-mono">{i.isCoinbase ? "" : i.valueSats === null ? "unknown" : btc(i.valueSats)}</span>
            </div>
          ))}
        </div>
        <div>
          <h3 className="mb-1 text-xs font-semibold">Outputs ({tx.outputs.length})</h3>
          {tx.outputs.map((o) => (
            <div key={o.index} className="flex items-center justify-between border-b border-border/50 py-1 text-xs">
              <span className="w-6 text-muted-foreground">#{o.index}</span>
              <span className="flex-1">
                <AddrCell a={o.address} />
                {o.spentByTxid !== undefined && <span className="ml-2 text-[10px] text-muted-foreground">{o.spentByTxid ? "spent" : "unspent"}</span>}
              </span>
              <span className="font-mono">{btc(o.valueSats)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ClusterTab() {
  const clusterId = useInvestigation((s) => s.focusedCluster);
  if (!clusterId) return <Empty>Right-click an address → “Show cluster addresses”, or click a cluster in the sidebar.</Empty>;
  if (clusterId.startsWith("local:")) return <LocalClusterView clusterId={clusterId} />;
  return <ClusterAddresses key={clusterId} clusterId={clusterId} />;
}

/** Locally inferred cluster: members on the graph and the co-spend evidence. */
function LocalClusterView({ clusterId }: { clusterId: string }) {
  const addresses = useInvestigation((s) => s.addresses);
  const graphAddresses = useInvestigation((s) => s.graphAddresses);
  const transactions = useInvestigation((s) => s.transactions);
  const view = useMemo(() => computeClusterView("local", addresses, graphAddresses, transactions), [addresses, graphAddresses, transactions]);
  const cluster = view.clusters.find((c) => c.id === clusterId);
  if (!cluster) return <Empty>This inferred cluster no longer exists in the loaded graph.</Empty>;
  return (
    <div className="p-4" data-testid="local-cluster">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-block size-3 rounded-full" style={{ background: cluster.color }} />
        <span className="font-medium">Inferred cluster</span>
        <Badge variant="outline" className="text-[10px]">locally-inferred</Badge>
        <span className="text-muted-foreground">
          {cluster.members.length} addresses on graph · heuristic: {cluster.heuristic} · confidence {Math.round(cluster.confidence * 100)}%
        </span>
      </div>
      <p className="mb-3 text-[11px] text-muted-foreground">
        Inferred from inputs spent together in the transactions below. CoinJoin, PayJoin or other collaborative transactions break this heuristic; it is not
        evidence of identity.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-1 text-xs font-semibold">Members</h3>
          {cluster.members.map((a) => (
            <div key={a} className="flex items-center justify-between border-b border-border/50 py-1 text-xs">
              <button className="font-mono hover:underline" onClick={() => useInvestigation.getState().select({ kind: "address", id: a }, "address")}>
                {a}
              </button>
              <span className="text-muted-foreground">{addresses[a]?.labels[0]?.name ?? ""}</span>
            </div>
          ))}
        </div>
        <div>
          <h3 className="mb-1 text-xs font-semibold">Evidence (co-spend transactions)</h3>
          {cluster.evidenceTxids.map((t) => (
            <div key={t} className="border-b border-border/50 py-1 font-mono text-xs">
              <button className="hover:underline" onClick={() => useInvestigation.getState().select({ kind: "tx", id: t }, "transaction")}>
                {shortTxid(t)}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ClusterAddresses({ clusterId }: { clusterId: string }) {
  const onGraph = useInvestigation((s) => s.graphAddresses);
  const [data, setData] = useState<WireClusterAddresses | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .getClusterAddresses(clusterId)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [clusterId]);
  if (error) return <Empty>{error}</Empty>;
  if (!data) return <Empty>Loading cluster {clusterId}…</Empty>;
  const onGraphSet = new Set(onGraph);
  const notOnGraph = data.addresses.filter((a) => !onGraphSet.has(a.address)).map((a) => a.address);
  return (
    <div className="p-4" data-testid="cluster-addresses">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-block size-3 rounded-full" style={{ background: clusterColor(clusterId) }} />
        <span className="font-medium">{data.cluster.label ?? "Unlabelled cluster"}</span>
        <Badge variant="outline" className="text-[10px]">{data.cluster.origin}</Badge>
        <span className="text-muted-foreground">
          showing {data.addresses.length}
          {data.total !== null ? ` of ${data.total.toLocaleString()}` : ""} addresses · heuristic: {data.cluster.heuristic}
        </span>
        <ProvenanceBadge provenance={data.provenance} />
        <Button size="xs" variant="outline" className="ml-auto" disabled={notOnGraph.length === 0} onClick={() => addAddressesToGraph(notOnGraph.slice(0, 25))}>
          <Plus /> Add {Math.min(25, notOnGraph.length)} to graph
        </Button>
      </div>
      <p className="mb-2 text-[11px] text-muted-foreground">Cluster membership is inferred by the provider; it suggests common control but is not a verified identity.</p>
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 font-normal">Address</th>
            <th className="py-1 text-right font-normal">Balance</th>
            <th className="py-1 text-right font-normal">Incoming txs</th>
            <th className="py-1 text-right font-normal">Last used (block)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.addresses.map((a) => (
            <tr key={a.address} className="border-t border-border/50">
              <td className="py-1 font-mono">{a.address}</td>
              <td className="py-1 text-right font-mono">{btc(a.balanceSats)}</td>
              <td className="py-1 text-right">{a.incomingTxCount ?? "—"}</td>
              <td className="py-1 text-right">{a.lastUsedInBlock ?? "—"}</td>
              <td className="py-1 text-right">
                <Button size="xs" variant="ghost" disabled={onGraphSet.has(a.address)} onClick={() => addAddressesToGraph([a.address])}>
                  {onGraphSet.has(a.address) ? "On graph" : <><Plus /> Add</>}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ExplorationTab() {
  const explorations = useInvestigation((s) => s.explorations);
  const setHighlighted = useInvestigation((s) => s.setHighlighted);
  if (explorations.length === 0) return <Empty>No explorations yet. Right-click an address node and choose an exploration direction.</Empty>;
  return (
    <div className="p-2" data-testid="exploration-history">
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1 font-normal">When</th>
            <th className="px-2 py-1 font-normal">Address</th>
            <th className="px-2 py-1 font-normal">Direction</th>
            <th className="px-2 py-1 font-normal">Filters</th>
            <th className="px-2 py-1 text-right font-normal">Matched / scanned</th>
            <th className="px-2 py-1 text-right font-normal">Added</th>
            <th className="px-2 py-1 font-normal">Notes</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {explorations.map((e) => (
            <tr key={e.id} className="border-t border-border/50 align-top">
              <td className="px-2 py-1 text-muted-foreground">{ago(e.at)}</td>
              <td className="px-2 py-1 font-mono">{shortAddr(e.address)}</td>
              <td className="px-2 py-1">{e.direction}</td>
              <td className="max-w-72 px-2 py-1 text-muted-foreground">{e.filtersSummary}</td>
              <td className="px-2 py-1 text-right">
                {e.matched} / {e.scanned} <span className="text-muted-foreground">({e.pagesFetched} pages)</span>
              </td>
              <td className="px-2 py-1 text-right">
                {e.addedTxids.length} tx · {e.addedAddresses.length} addr
              </td>
              <td className="px-2 py-1 text-[11px] text-muted-foreground">
                {e.truncated && <div className="text-amber-400">limit reached — more history exists</div>}
                {e.stoppedAtDateFrom && <div>stopped at start of time range</div>}
                {e.cappedAddresses > 0 && <div className="text-amber-400">{e.cappedAddresses} lower-value counterparties not added (node cap)</div>}
                {e.labelChecksIncomplete > 0 && e.filtersSummary.includes("excl. known entities") && (
                  <div className="text-amber-400">{e.labelChecksIncomplete} counterparties not checked for entity labels</div>
                )}
                {e.excluded.map((x) => (
                  <div key={x.address} title={x.address}>
                    skipped {shortAddr(x.address)}: {x.reason}
                  </div>
                ))}
                <div>via {e.providers.join(", ") || "cache"}</div>
              </td>
              <td className="px-2 py-1 text-right">
                <Button size="xs" variant="ghost" onClick={() => setHighlighted([...e.addedTxids.map(txNodeId), ...e.addedAddresses.map(addrNodeId)])}>
                  Highlight
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProvidersTab() {
  const [data, setData] = useState<ProvidersHealthResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (probe: boolean) => {
    setBusy(true);
    try {
      setData(await api.providersHealth(probe));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    api.providersHealth(false).then((d) => !cancelled && setData(d));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="p-4" data-testid="providers">
      <div className="mb-2 flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => refresh(true)} disabled={busy}>
          <RefreshCw className={cn(busy && "animate-spin")} /> Probe providers
        </Button>
        {data && (
          <span className="text-[11px] text-muted-foreground">
            Routing — chain: {data.routing.transaction.join(" → ") || "none"} · attribution: {data.routing.walletCluster.join(" → ") || "none"}
          </span>
        )}
      </div>
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 font-normal">Provider</th>
            <th className="py-1 font-normal">Enabled</th>
            <th className="py-1 font-normal">Capabilities</th>
            <th className="py-1 font-normal">Circuit</th>
            <th className="py-1 font-normal">OK / Fail</th>
            <th className="py-1 font-normal">Avg latency</th>
            <th className="py-1 font-normal">Last probe</th>
            <th className="py-1 font-normal">Last error</th>
          </tr>
        </thead>
        <tbody>
          {data?.providers.map((p) => (
            <tr key={p.provider} className="border-t border-border/50">
              <td className="py-1 font-medium">{p.displayName}</td>
              <td className="py-1">{p.enabled ? "yes" : <span className="text-muted-foreground">no</span>}</td>
              <td className="py-1 text-muted-foreground">
                {Object.entries(p.capabilities)
                  .filter(([, v]) => v)
                  .map(([k]) => k)
                  .join(", ")}
              </td>
              <td className={cn("py-1", p.circuit === "open" ? "text-red-400" : p.circuit === "half_open" ? "text-amber-400" : "text-green-400")}>{p.circuit}</td>
              <td className="py-1">
                {p.successCount} / {p.failureCount}
              </td>
              <td className="py-1">{p.avgLatencyMs !== null ? `${p.avgLatencyMs} ms` : "—"}</td>
              <td className="py-1">{p.lastProbe ? `${p.lastProbe.ok ? "ok" : "fail"} ${ago(p.lastProbe.at)}${p.lastProbe.chainTipHeight ? ` · tip ${p.lastProbe.chainTipHeight}` : ""}` : "—"}</td>
              <td className="max-w-64 truncate py-1 text-muted-foreground" title={p.lastError ?? ""}>
                {p.lastError ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function BottomPanel() {
  const tab = useInvestigation((s) => s.bottomTab);
  const setTab = useInvestigation((s) => s.setBottomTab);
  return (
    <div className="h-72 shrink-0 border-t border-border bg-card/40" data-testid="bottom-panel">
      <Tabs value={tab} onValueChange={(v) => setTab(v as BottomTab)} className="flex h-full flex-col gap-0">
        <TabsList variant="line" className="w-full justify-start rounded-none border-b border-border px-2">
          <TabsTrigger value="address" className="flex-none">Address</TabsTrigger>
          <TabsTrigger value="transactions" className="flex-none">Transactions</TabsTrigger>
          <TabsTrigger value="transaction" className="flex-none">Transaction</TabsTrigger>
          <TabsTrigger value="cluster" className="flex-none">Cluster</TabsTrigger>
          <TabsTrigger value="exploration" className="flex-none">Exploration</TabsTrigger>
          <TabsTrigger value="trace" className="flex-none">Trace</TabsTrigger>
          <TabsTrigger value="providers" className="flex-none">Providers</TabsTrigger>
        </TabsList>
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <TabsContent value="address"><AddressTab /></TabsContent>
          <TabsContent value="transactions"><TransactionsTab /></TabsContent>
          <TabsContent value="transaction"><TransactionTab /></TabsContent>
          <TabsContent value="cluster"><ClusterTab /></TabsContent>
          <TabsContent value="exploration"><ExplorationTab /></TabsContent>
          <TabsContent value="trace"><TracePanel /></TabsContent>
          <TabsContent value="providers"><ProvidersTab /></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
