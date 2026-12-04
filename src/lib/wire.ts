import type { BitcoinTransaction } from "@/domain/models";
import type { WireTransaction } from "@/lib/api-client";

/** Rehydrates satoshi strings into bigint so domain functions can be used client-side. */
export function fromWireTx(tx: WireTransaction): BitcoinTransaction {
  return {
    ...tx,
    feeSats: tx.feeSats === null ? null : BigInt(tx.feeSats),
    inputs: tx.inputs.map((i) => ({ ...i, valueSats: i.valueSats === null ? null : BigInt(i.valueSats) })),
    outputs: tx.outputs.map((o) => ({ ...o, valueSats: BigInt(o.valueSats) })),
  };
}
