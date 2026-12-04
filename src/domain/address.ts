import { bech32, bech32m, createBase58check } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";

/**
 * Bitcoin address validation (base58check + BIP-173 bech32 + BIP-350 bech32m).
 * Pure, dependency-light and usable on both server and client.
 */

export type BitcoinNetwork = "mainnet" | "testnet" | "regtest";

export type AddressType =
  | "p2pkh"
  | "p2sh"
  | "p2wpkh"
  | "p2wsh"
  | "p2tr"
  | "witness_unknown";

export interface AddressValidationOk {
  valid: true;
  address: string;
  network: BitcoinNetwork;
  type: AddressType;
}

export interface AddressValidationError {
  valid: false;
  address: string;
  reason: string;
}

export type AddressValidationResult = AddressValidationOk | AddressValidationError;

const b58c = createBase58check(sha256);

const BASE58_VERSIONS: Record<number, { network: BitcoinNetwork; type: AddressType }> = {
  0x00: { network: "mainnet", type: "p2pkh" },
  0x05: { network: "mainnet", type: "p2sh" },
  0x6f: { network: "testnet", type: "p2pkh" },
  0xc4: { network: "testnet", type: "p2sh" },
};

const HRP_NETWORK: Record<string, BitcoinNetwork> = {
  bc: "mainnet",
  tb: "testnet",
  bcrt: "regtest",
};

function fail(address: string, reason: string): AddressValidationError {
  return { valid: false, address, reason };
}

function validateBase58(address: string): AddressValidationResult {
  let payload: Uint8Array;
  try {
    payload = b58c.decode(address);
  } catch {
    return fail(address, "invalid base58check encoding or checksum");
  }
  if (payload.length !== 21) return fail(address, "invalid base58 payload length");
  const version = BASE58_VERSIONS[payload[0]];
  if (!version) return fail(address, `unknown base58 version byte 0x${payload[0].toString(16)}`);
  return { valid: true, address, ...version };
}

function validateSegwit(address: string): AddressValidationResult {
  // Mixed case is invalid per BIP-173.
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) {
    return fail(address, "mixed-case bech32 address");
  }
  const lower = address.toLowerCase();
  const sep = lower.lastIndexOf("1");
  const hrp = lower.slice(0, sep);
  const network = HRP_NETWORK[hrp];
  if (!network) return fail(address, `unknown bech32 prefix "${hrp}"`);

  // Witness version is the first data character; it determines the checksum variant.
  let decoded: { prefix: string; words: number[] } | undefined;
  let usedBech32m = false;
  try {
    decoded = bech32.decode(lower as `${string}1${string}`, 90);
  } catch {
    try {
      decoded = bech32m.decode(lower as `${string}1${string}`, 90);
      usedBech32m = true;
    } catch {
      return fail(address, "invalid bech32/bech32m checksum");
    }
  }
  const [version, ...rest] = decoded.words;
  if (version === undefined || version > 16) return fail(address, "invalid witness version");
  if (version === 0 && usedBech32m) return fail(address, "witness v0 must use bech32 (BIP-173)");
  if (version !== 0 && !usedBech32m) return fail(address, "witness v1+ must use bech32m (BIP-350)");

  let program: Uint8Array;
  try {
    program = bech32.fromWords(rest);
  } catch {
    return fail(address, "invalid witness program padding");
  }
  if (program.length < 2 || program.length > 40) return fail(address, "invalid witness program length");

  let type: AddressType;
  if (version === 0) {
    if (program.length === 20) type = "p2wpkh";
    else if (program.length === 32) type = "p2wsh";
    else return fail(address, "invalid v0 witness program length");
  } else if (version === 1 && program.length === 32) {
    type = "p2tr";
  } else {
    type = "witness_unknown";
  }
  return { valid: true, address: lower, network, type };
}

export function validateBitcoinAddress(input: string): AddressValidationResult {
  const address = input.trim();
  if (address.length < 14 || address.length > 90) return fail(address, "invalid length");
  if (/^(bc|tb|bcrt)1/i.test(address)) return validateSegwit(address);
  if (/^[123mn]/.test(address)) return validateBase58(address);
  return fail(address, "unrecognised address format");
}

export function isValidBitcoinAddress(input: string, network?: BitcoinNetwork): boolean {
  const r = validateBitcoinAddress(input);
  return r.valid && (network === undefined || r.network === network);
}

/**
 * Canonical form used as identity. Bech32 addresses are case-insensitive and
 * normalised to lower case; base58 addresses are case-sensitive and kept as is.
 */
export function canonicalAddress(input: string): string {
  const r = validateBitcoinAddress(input);
  return r.valid ? r.address : input.trim();
}

// ---------------------------------------------------------------------------
// Encoding helpers (used by mock fixtures to generate checksum-valid addresses)
// ---------------------------------------------------------------------------

export function encodeBase58Address(version: number, hash160: Uint8Array): string {
  if (hash160.length !== 20) throw new Error("hash160 must be 20 bytes");
  const payload = new Uint8Array(21);
  payload[0] = version;
  payload.set(hash160, 1);
  return b58c.encode(payload);
}

export function encodeSegwitAddress(hrp: "bc" | "tb" | "bcrt", version: number, program: Uint8Array): string {
  const words = [version, ...bech32.toWords(program)];
  const coder = version === 0 ? bech32 : bech32m;
  return coder.encode(hrp, words, 90);
}
