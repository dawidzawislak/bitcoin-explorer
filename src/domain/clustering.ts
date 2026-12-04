/**
 * Local clustering heuristics over loaded transactions.
 *
 * Common-input-ownership (CIOH): addresses spent together as inputs of one transaction are
 * assumed to be controlled by the same wallet. This is a HEURISTIC — it is broken by
 * CoinJoin / PayJoin and collaborative transactions — so results are tagged
 * `locally-inferred`, carry a modest confidence and keep their evidence transactions.
 */
import type { BitcoinTransaction } from "./models";

export const LOCAL_CIOH_HEURISTIC = "common-input-ownership (local)";
export const LOCAL_CIOH_CONFIDENCE = 0.5;

export interface LocalCluster {
  /** `local:<lexicographically smallest member>` — stable while the cluster grows. */
  id: string;
  addresses: string[];
  /** Transactions whose co-spent inputs linked the members. */
  evidenceTxids: string[];
}

export interface LocalClusteringResult {
  clusters: LocalCluster[];
  byAddress: Map<string, LocalCluster>;
  /** Multi-input transactions ignored because they look collaborative. */
  skipped: { txid: string; reason: string }[];
}

/**
 * CoinJoin-like pattern: several distinct input addresses and a group of ≥ 2 equal-value
 * outputs at least half as large as the number of distinct inputs (e.g. Whirlpool, Wasabi).
 */
export function looksLikeCoinJoin(tx: BitcoinTransaction): boolean {
  const inputs = new Set(tx.inputs.map((i) => i.address).filter(Boolean));
  if (inputs.size < 2) return false;
  const counts = new Map<bigint, number>();
  for (const o of tx.outputs) if (o.address) counts.set(o.valueSats, (counts.get(o.valueSats) ?? 0) + 1);
  const maxEqual = Math.max(0, ...counts.values());
  return maxEqual >= 2 && maxEqual >= inputs.size / 2 && maxEqual >= 3;
}

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    let p = this.parent.get(x) ?? x;
    if (p !== x) {
      p = this.find(p);
      this.parent.set(x, p);
    }
    return p;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

export function inferCommonInputClusters(transactions: Iterable<BitcoinTransaction>): LocalClusteringResult {
  const uf = new UnionFind();
  const evidence = new Map<string, Set<string>>(); // address → txids
  const skipped: LocalClusteringResult["skipped"] = [];
  for (const tx of transactions) {
    if (tx.inputs.some((i) => i.isCoinbase)) continue;
    const inputs = [...new Set(tx.inputs.map((i) => i.address).filter((a): a is string => !!a))];
    if (inputs.length < 2) continue;
    if (looksLikeCoinJoin(tx)) {
      skipped.push({ txid: tx.txid, reason: "coinjoin-like equal-value outputs" });
      continue;
    }
    for (let i = 1; i < inputs.length; i++) uf.union(inputs[0], inputs[i]);
    for (const a of inputs) {
      const s = evidence.get(a) ?? new Set();
      s.add(tx.txid);
      evidence.set(a, s);
    }
  }
  const groups = new Map<string, string[]>();
  for (const a of evidence.keys()) {
    const root = uf.find(a);
    const g = groups.get(root) ?? [];
    g.push(a);
    groups.set(root, g);
  }
  const clusters: LocalCluster[] = [];
  const byAddress = new Map<string, LocalCluster>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    members.sort();
    const txids = new Set<string>();
    for (const m of members) for (const t of evidence.get(m) ?? []) txids.add(t);
    const c: LocalCluster = { id: `local:${members[0]}`, addresses: members, evidenceTxids: [...txids].sort() };
    clusters.push(c);
    for (const m of members) byAddress.set(m, c);
  }
  clusters.sort((a, b) => b.addresses.length - a.addresses.length || a.id.localeCompare(b.id));
  return { clusters, byAddress, skipped };
}
