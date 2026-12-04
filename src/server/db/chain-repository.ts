import { sql } from "drizzle-orm";
import type { AddressInfo, AddressLabel, BitcoinTransaction, ClusterAssignment, Provenance } from "@/domain/models";
import type { Database } from "./client";
import * as s from "./schema";

const toDate = (unix: number | null | undefined) => (unix === null || unix === undefined ? null : new Date(unix * 1000));

/**
 * Write-through store for observed chain/attribution data. Upserts overwrite older
 * observations so reorgs (changed block height/hash/status) are reflected.
 */
export class ChainDataRepository {
  constructor(private readonly db: Database) {}

  async upsertAddressInfo(info: AddressInfo, provenance: Provenance) {
    const row = {
      address: info.address,
      network: info.network,
      balanceSats: info.balanceSats,
      totalReceivedSats: info.totalReceivedSats,
      totalSentSats: info.totalSentSats,
      txCount: info.txCount,
      firstSeenAt: toDate(info.firstSeenAt),
      lastSeenAt: toDate(info.lastSeenAt),
      provider: provenance.provider,
      fetchedAt: new Date(provenance.fetchedAt * 1000),
    };
    await this.db.insert(s.addresses).values(row).onConflictDoUpdate({ target: s.addresses.address, set: row });
  }

  async upsertTransactions(txs: BitcoinTransaction[]) {
    if (txs.length === 0) return;
    await this.db.transaction(async (trx) => {
      for (const tx of txs) {
        const row = {
          txid: tx.txid,
          status: tx.status,
          blockHeight: tx.blockHeight,
          blockHash: tx.blockHash,
          timestamp: toDate(tx.timestamp),
          confirmations: tx.confirmations,
          feeSats: tx.feeSats,
          complete: tx.complete,
          provider: tx.provider,
          fetchedAt: new Date(tx.provenance.fetchedAt * 1000),
          provenance: tx.provenance,
        };
        await trx.insert(s.transactions).values(row).onConflictDoUpdate({ target: s.transactions.txid, set: row });
        await trx.delete(s.txInputs).where(sql`${s.txInputs.txid} = ${tx.txid}`);
        await trx.delete(s.txOutputs).where(sql`${s.txOutputs.txid} = ${tx.txid}`);
        if (tx.inputs.length)
          await trx.insert(s.txInputs).values(
            tx.inputs.map((i) => ({
              txid: tx.txid,
              idx: i.index,
              prevTxid: i.prevTxid,
              prevVout: i.prevVout,
              address: i.address,
              valueSats: i.valueSats,
              isCoinbase: i.isCoinbase,
            })),
          );
        if (tx.outputs.length)
          await trx.insert(s.txOutputs).values(
            tx.outputs.map((o) => ({
              txid: tx.txid,
              idx: o.index,
              address: o.address,
              valueSats: o.valueSats,
              scriptType: o.scriptType,
              spentByTxid: o.spentByTxid ?? null,
            })),
          );
      }
    });
  }

  async upsertClusterAssignment(a: ClusterAssignment) {
    const c = a.cluster;
    const cluster = {
      id: c.id,
      provider: c.provider,
      externalClusterId: c.externalClusterId,
      label: c.label,
      confidence: c.confidence,
      origin: c.origin,
      heuristic: c.heuristic,
      addressCount: c.addressCount,
      fetchedAt: new Date(c.provenance.fetchedAt * 1000),
    };
    await this.db.insert(s.clusters).values(cluster).onConflictDoUpdate({ target: s.clusters.id, set: cluster });
    const assignment = { address: a.address, clusterId: c.id, provider: c.provider, origin: c.origin, fetchedAt: cluster.fetchedAt };
    await this.db
      .insert(s.clusterAssignments)
      .values(assignment)
      .onConflictDoUpdate({ target: [s.clusterAssignments.address, s.clusterAssignments.clusterId], set: assignment });
  }

  /**
   * Stores provider-reported labels. Investigator fields (verification, note, entity link) are
   * never overwritten by a provider refresh.
   */
  async upsertLabels(address: string, labels: AddressLabel[]) {
    for (const l of labels) {
      if (l.source === "user") continue; // user labels are written by the label store
      const row = {
        address,
        name: l.name,
        category: l.category,
        source: l.source,
        confidence: l.confidence,
        fetchedAt: new Date(l.provenance.fetchedAt * 1000),
      };
      await this.db
        .insert(s.addressLabels)
        .values(row)
        .onConflictDoUpdate({
          target: [s.addressLabels.address, s.addressLabels.source, s.addressLabels.name],
          set: { category: row.category, confidence: row.confidence, fetchedAt: row.fetchedAt },
        });
    }
  }
}
