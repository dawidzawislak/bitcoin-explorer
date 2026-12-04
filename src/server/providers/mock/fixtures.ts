/**
 * Deterministic fixture dataset for development and tests (no external API usage).
 *
 * All addresses are checksum-valid mainnet addresses DERIVED from seed strings
 * (sha256(seed)); they are synthetic and not expected to exist on-chain.
 * The transaction set is internally consistent UTXO data: every input spends a
 * previous output of the dataset (or is a coinbase) and fee = Σin − Σout.
 *
 * Storyline:
 *   coinbase → MINING POOL → (exchange hot wallet, victim wallet)
 *   victim co-spends two addresses (common-input-ownership) → suspects
 *   suspect → MIXER → suspect + merchant service; suspect → EXCHANGE deposit
 *   plus one unconfirmed (mempool) transaction and an OP_RETURN output.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { encodeBase58Address, encodeSegwitAddress } from "@/domain/address";
import type { EntityCategory } from "@/domain/models";

type Kind = "p2pkh" | "p2sh" | "p2wpkh" | "p2tr";

export function deriveAddress(seed: string, kind: Kind): string {
  const h = sha256(utf8ToBytes(`bfe-fixture:${seed}`));
  switch (kind) {
    case "p2pkh":
      return encodeBase58Address(0x00, h.slice(0, 20));
    case "p2sh":
      return encodeBase58Address(0x05, h.slice(0, 20));
    case "p2wpkh":
      return encodeSegwitAddress("bc", 0, h.slice(0, 20));
    case "p2tr":
      return encodeSegwitAddress("bc", 1, h);
  }
}

export function deriveTxid(seed: string): string {
  return bytesToHex(sha256(utf8ToBytes(`bfe-fixture-tx:${seed}`)));
}

export const A = {
  MINING_POOL: deriveAddress("mining-pool-payout", "p2pkh"),
  EXCHANGE_HOT_1: deriveAddress("exchange-hot-1", "p2wpkh"),
  EXCHANGE_HOT_2: deriveAddress("exchange-hot-2", "p2wpkh"),
  EXCHANGE_DEPOSIT: deriveAddress("exchange-deposit-1", "p2sh"),
  VICTIM_1: deriveAddress("victim-1", "p2wpkh"),
  VICTIM_2: deriveAddress("victim-2", "p2wpkh"),
  SUSPECT_1: deriveAddress("suspect-1", "p2tr"),
  SUSPECT_2: deriveAddress("suspect-2", "p2wpkh"),
  SUSPECT_3: deriveAddress("suspect-3", "p2wpkh"),
  SUSPECT_4: deriveAddress("suspect-4", "p2tr"),
  MIXER_1: deriveAddress("mixer-1", "p2wpkh"),
  MIXER_2: deriveAddress("mixer-2", "p2wpkh"),
  MERCHANT: deriveAddress("merchant-1", "p2sh"),
} as const;

export interface FixtureCluster {
  walletId: string;
  label: string | null;
  category: EntityCategory | null;
  addresses: string[];
}

/** WalletExplorer-style 16-hex wallet ids. */
export const FIXTURE_CLUSTERS: FixtureCluster[] = [
  { walletId: "0000a1b2c3d4e5f6", label: "GravelPool", category: "mining_pool", addresses: [A.MINING_POOL] },
  {
    walletId: "00001e7158503ed8",
    label: "KestrelExchange.com",
    category: "exchange",
    addresses: [A.EXCHANGE_HOT_1, A.EXCHANGE_HOT_2, A.EXCHANGE_DEPOSIT],
  },
  { walletId: "0000beefcafe0042", label: "MurkMixer", category: "mixer", addresses: [A.MIXER_1, A.MIXER_2] },
  { walletId: "00005ca1ab1e0007", label: "LumenPay", category: "service", addresses: [A.MERCHANT] },
  // Unlabelled cluster: the victim's two addresses were co-spent in TX_THEFT.
  { walletId: "3f2a9c11d07be854", label: null, category: null, addresses: [A.VICTIM_1, A.VICTIM_2] },
];

export interface FixtureTx {
  seed: string;
  /** unix seconds; null = mempool first-seen unknown */
  time: number | null;
  height: number | null;
  inputs: Array<{ from: string; vout: number } | "coinbase">;
  outputs: Array<{ address: string | null; sats: bigint }>;
}

export const FIXTURE_TIP_HEIGHT = 978_700;
const BASE = 1_780_000_000; // 2026-05-28
const DAY = 86_400;
const BTC = 100_000_000n;
const btc = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * BTC + BigInt(f.padEnd(8, "0"));
};

/** Ordered by time. Inputs reference outputs of earlier fixture txs by seed + vout. */
export const FIXTURE_TXS: FixtureTx[] = [
  {
    seed: "coinbase",
    time: BASE,
    height: 952_000,
    inputs: ["coinbase"],
    outputs: [{ address: A.MINING_POOL, sats: btc("3.13") }],
  },
  {
    seed: "pool-payout",
    time: BASE + 2 * DAY,
    height: 952_290,
    inputs: [{ from: "coinbase", vout: 0 }],
    outputs: [
      { address: A.EXCHANGE_HOT_1, sats: btc("1.0") },
      { address: A.VICTIM_1, sats: btc("2.0") },
      { address: A.MINING_POOL, sats: btc("0.1299") },
    ],
  },
  {
    seed: "exchange-withdrawal",
    time: BASE + 10 * DAY,
    height: 953_440,
    inputs: [{ from: "pool-payout", vout: 0 }],
    outputs: [
      { address: A.VICTIM_2, sats: btc("0.5") },
      { address: A.EXCHANGE_HOT_2, sats: btc("0.4999") },
    ],
  },
  {
    // Multi-input / multi-output: does NOT mean each input funded each output.
    seed: "theft",
    time: BASE + 60 * DAY,
    height: 960_640,
    inputs: [
      { from: "pool-payout", vout: 1 },
      { from: "exchange-withdrawal", vout: 0 },
    ],
    outputs: [
      { address: A.SUSPECT_1, sats: btc("1.8") },
      { address: A.SUSPECT_2, sats: btc("0.6999") },
    ],
  },
  {
    seed: "to-mixer",
    time: BASE + 61 * DAY,
    height: 960_784,
    inputs: [{ from: "theft", vout: 0 }],
    outputs: [
      { address: A.MIXER_1, sats: btc("1.0") },
      { address: A.SUSPECT_3, sats: btc("0.7999") },
    ],
  },
  {
    seed: "exchange-to-mixer",
    time: BASE + 62 * DAY,
    height: 960_930,
    inputs: [{ from: "exchange-withdrawal", vout: 1 }],
    outputs: [
      { address: A.MIXER_2, sats: btc("0.4") },
      { address: A.EXCHANGE_HOT_2, sats: btc("0.0998") },
    ],
  },
  {
    seed: "mixer-out",
    time: BASE + 63 * DAY,
    height: 961_070,
    inputs: [
      { from: "to-mixer", vout: 0 },
      { from: "exchange-to-mixer", vout: 0 },
    ],
    outputs: [
      { address: A.SUSPECT_4, sats: btc("0.9") },
      { address: A.MERCHANT, sats: btc("0.4999") },
    ],
  },
  {
    seed: "exchange-deposit",
    time: BASE + 90 * DAY,
    height: 964_960,
    inputs: [{ from: "theft", vout: 1 }],
    outputs: [
      { address: A.EXCHANGE_DEPOSIT, sats: btc("0.6998") },
      { address: null, sats: 0n }, // OP_RETURN
    ],
  },
  {
    seed: "suspect-consolidation",
    time: BASE + 150 * DAY,
    height: 973_600,
    inputs: [{ from: "to-mixer", vout: 1 }],
    outputs: [
      { address: A.EXCHANGE_HOT_1, sats: btc("0.3") },
      { address: A.SUSPECT_2, sats: btc("0.4998") },
    ],
  },
  {
    seed: "mempool-spend",
    time: null,
    height: null,
    inputs: [{ from: "mixer-out", vout: 0 }],
    outputs: [
      { address: A.SUSPECT_1, sats: btc("0.5") },
      { address: A.SUSPECT_4, sats: btc("0.3999") },
    ],
  },
];
