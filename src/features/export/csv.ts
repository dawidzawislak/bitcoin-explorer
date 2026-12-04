/**
 * CSV exports (RFC 4180). Cells that a spreadsheet would interpret as a formula are
 * neutralised (CSV injection): labels and other strings come from external providers.
 */
import { formatBtc } from "@/domain/money";
import type { InvestigationFileV1 } from "./investigation-file";

type Cell = string | number | boolean | null | undefined;

export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : "");
const btc = (sats: string | null | undefined) => (sats === null || sats === undefined ? "" : formatBtc(BigInt(sats)));

export function addressesCsv(f: InvestigationFileV1, traceRoles: Record<string, string> = {}): string {
  const rows = f.graph.addresses.map((a) => {
    const d = f.addresses[a];
    const n = d?.node;
    const c = d?.clusters[0]?.cluster;
    const l = d?.labels[0];
    return [
      a,
      n?.balanceSats,
      btc(n?.balanceSats),
      n?.totalReceivedSats,
      n?.totalSentSats,
      n?.txCount,
      iso(n?.firstSeenAt),
      iso(n?.lastSeenAt),
      c?.id,
      c?.label,
      c?.origin,
      c?.heuristic,
      l?.name,
      l?.category,
      l?.source,
      l ? (l.verifiedAt !== null ? "yes" : "no") : "",
      traceRoles[a],
      d?.info?.provenance.provider,
      iso(d?.info?.provenance.fetchedAt),
    ];
  });
  return toCsv(
    [
      "address",
      "balance_sats",
      "balance_btc",
      "total_received_sats",
      "total_sent_sats",
      "tx_count",
      "first_seen_utc",
      "last_seen_utc",
      "cluster_id",
      "cluster_label",
      "cluster_origin",
      "cluster_heuristic",
      "label",
      "label_category",
      "label_source",
      "label_verified",
      "trace_role",
      "data_provider",
      "fetched_at_utc",
    ],
    rows,
  );
}

export function transactionsCsv(f: InvestigationFileV1): string {
  const rows = Object.values(f.transactions).map((t) => [
    t.txid,
    t.status,
    t.blockHeight,
    iso(t.timestamp),
    t.confirmations,
    t.feeSats,
    t.inputs.length,
    t.outputs.length,
    t.outputs.reduce((s, o) => s + BigInt(o.valueSats), 0n).toString(),
    t.complete ? "yes" : "no",
    t.provenance.provider,
    iso(t.provenance.fetchedAt),
  ]);
  return toCsv(["txid", "status", "block_height", "block_time_utc", "confirmations", "fee_sats", "input_count", "output_count", "total_out_sats", "complete", "provider", "fetched_at_utc"], rows);
}

/** One row per transaction input/output — the exact UTXO structure. */
export function transactionIoCsv(f: InvestigationFileV1): string {
  const rows: Cell[][] = [];
  for (const t of Object.values(f.transactions)) {
    for (const i of t.inputs) rows.push([t.txid, "input", i.index, i.isCoinbase ? "coinbase" : i.address, i.valueSats, btc(i.valueSats), i.prevTxid, i.prevVout, ""]);
    for (const o of t.outputs) rows.push([t.txid, "output", o.index, o.address, o.valueSats, btc(o.valueSats), "", "", o.spentByTxid ?? ""]);
  }
  return toCsv(["txid", "role", "index", "address", "value_sats", "value_btc", "prev_txid", "prev_vout", "spent_by_txid"], rows);
}

/** One row per path step of every trace in the file. */
export function tracePathsCsv(f: InvestigationFileV1): string {
  const rows: Cell[][] = [];
  for (const t of f.traces) {
    const txById = new Map(t.result.transactions.map((x) => [x.txid, x]));
    t.result.paths.forEach((p, pi) => {
      p.steps.forEach((st, si) => {
        const next = p.steps[si + 1];
        const tx = st.txid ? txById.get(st.txid) : undefined;
        const paid = tx && next ? tx.outputs.filter((o) => o.address === next.address).reduce((s, o) => s + BigInt(o.valueSats), 0n).toString() : "";
        rows.push([
          t.jobId,
          pi + 1,
          p.kind,
          p.source,
          p.end,
          p.hops,
          p.terminal?.category,
          p.terminal?.label,
          si,
          st.address,
          st.txid,
          paid,
          si === 0 ? p.estimate?.finalSats : "",
          si === 0 && p.estimate ? `${p.estimate.method} (heuristic estimate)` : "",
        ]);
      });
    });
  }
  return toCsv(
    ["trace_job", "path_no", "kind", "source", "end", "hops", "stop_category", "stop_label", "step_no", "address", "txid_to_next", "paid_to_next_sats", "estimate_final_sats", "estimate_method"],
    rows,
  );
}
