import type { AddressInfo, AddressLabel, BitcoinTransaction } from "@/domain/models";
import { sumSats } from "@/domain/money";
import * as blockchair from "./blockchair";
import * as esplora from "./esplora";
import * as tokenview from "./tokenview";
import * as walletexplorer from "./walletexplorer";

export interface ConsistencyIssue {
  code: "fee_mismatch" | "outputs_exceed_inputs" | "incomplete_inputs" | "duplicate_index" | "mempool_with_height";
  message: string;
}

/**
 * Single entry point for converting provider payloads into domain objects, plus
 * provider-independent sanity checks. Adapters depend on this service rather than
 * on each other's formats; business logic only ever sees domain types.
 */
export class DataNormalizationService {
  readonly tokenview = tokenview;
  readonly walletexplorer = walletexplorer;
  readonly esplora = esplora;
  readonly blockchair = blockchair;

  /** Structural checks on a normalised transaction. Does not throw: returns issues. */
  checkTransaction(tx: BitcoinTransaction): ConsistencyIssue[] {
    const issues: ConsistencyIssue[] = [];
    const vinIdx = new Set(tx.inputs.map((i) => i.index));
    const voutIdx = new Set(tx.outputs.map((o) => o.index));
    if (vinIdx.size !== tx.inputs.length || voutIdx.size !== tx.outputs.length) {
      issues.push({ code: "duplicate_index", message: "duplicate vin/vout index" });
    }
    if (tx.status === "mempool" && tx.blockHeight !== null) {
      issues.push({ code: "mempool_with_height", message: "mempool tx reports a block height" });
    }
    const isCoinbase = tx.inputs.some((i) => i.isCoinbase);
    if (isCoinbase) return issues;
    if (tx.inputs.some((i) => i.valueSats === null)) {
      issues.push({ code: "incomplete_inputs", message: "one or more input values are unknown" });
      return issues;
    }
    const totalIn = sumSats(tx.inputs.map((i) => i.valueSats ?? 0n));
    const totalOut = sumSats(tx.outputs.map((o) => o.valueSats));
    if (tx.complete && totalOut > totalIn) {
      issues.push({ code: "outputs_exceed_inputs", message: `outputs ${totalOut} > inputs ${totalIn}` });
    }
    if (tx.complete && tx.feeSats !== null && totalIn - totalOut !== tx.feeSats) {
      issues.push({ code: "fee_mismatch", message: `reported fee ${tx.feeSats} ≠ inputs−outputs ${totalIn - totalOut}` });
    }
    return issues;
  }

  /**
   * Merges address info from several providers, field by field, taking the first
   * non-null value in priority order. Returns which provider supplied each field.
   */
  mergeAddressInfo(
    parts: Array<{ provider: string; info: AddressInfo }>,
  ): { info: AddressInfo; fieldSources: Partial<Record<keyof AddressInfo, string>> } {
    if (parts.length === 0) throw new Error("mergeAddressInfo requires at least one part");
    const info = { ...parts[0].info };
    const fieldSources: Partial<Record<keyof AddressInfo, string>> = {};
    const keys = Object.keys(info) as (keyof AddressInfo)[];
    for (const key of keys) {
      for (const p of parts) {
        if (p.info[key] !== null && p.info[key] !== undefined) {
          (info as Record<string, unknown>)[key] = p.info[key];
          fieldSources[key] = p.provider;
          break;
        }
      }
    }
    return { info, fieldSources };
  }

  /** Deduplicates labels by (name, source), keeping the highest-confidence entry. */
  dedupeLabels(labels: AddressLabel[]): AddressLabel[] {
    const map = new Map<string, AddressLabel>();
    for (const l of labels) {
      const key = `${l.source}|${l.name.toLowerCase()}`;
      const prev = map.get(key);
      if (!prev || l.confidence > prev.confidence) map.set(key, l);
    }
    return [...map.values()];
  }
}

export const normalization = new DataNormalizationService();
