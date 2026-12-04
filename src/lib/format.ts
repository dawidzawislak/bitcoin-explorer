import { formatBtc } from "@/domain/money";

/** Formats a wire satoshi string (or null) as BTC. */
export function btc(sats: string | null | undefined): string {
  if (sats === null || sats === undefined) return "—";
  return `${formatBtc(BigInt(sats))} BTC`;
}

export function shortAddr(a: string, head = 8, tail = 6): string {
  if (a.length <= head + tail + 1) return a;
  return tail > 0 ? `${a.slice(0, head)}…${a.slice(-tail)}` : `${a.slice(0, head)}…`;
}

export function shortTxid(t: string): string {
  return `${t.slice(0, 10)}…${t.slice(-6)}`;
}

export function dateTime(unix: number | null | undefined): string {
  if (unix === null || unix === undefined) return "—";
  return new Date(unix * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function ago(unix: number | null | undefined): string {
  if (!unix) return "—";
  const s = Math.floor(Date.now() / 1000) - unix;
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
