import { describe, expect, it } from "vitest";
import { canonicalAddress, encodeBase58Address, encodeSegwitAddress, validateBitcoinAddress } from "@/domain/address";

describe("validateBitcoinAddress", () => {
  it.each([
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "mainnet", "p2pkh"],
    ["3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", "mainnet", "p2sh"],
    ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "mainnet", "p2wpkh"],
    ["BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4", "mainnet", "p2wpkh"],
    ["bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3", "mainnet", "p2wsh"],
    ["bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0", "mainnet", "p2tr"],
    ["bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs", "mainnet", "witness_unknown"],
    ["tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7", "testnet", "p2wsh"],
    ["mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn", "testnet", "p2pkh"],
  ])("accepts %s", (addr, network, type) => {
    const r = validateBitcoinAddress(addr);
    expect(r.valid).toBe(true);
    if (r.valid) {
      expect(r.network).toBe(network);
      expect(r.type).toBe(type);
    }
  });

  it.each([
    ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5", "bad bech32 checksum"],
    ["bc1QW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "mixed case"],
    ["bc1zw508d6qejxtdg4y5r3zarvaryvqyzf3du", "v2 with bech32 (not bech32m) checksum"],
    ["tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47", "v0 with bech32m checksum"],
    ["BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P", "invalid v0 program length"],
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb", "bad base58 checksum"],
    ["0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe", "ethereum address"],
    ["", "empty"],
  ])("rejects %s (%s)", (addr) => {
    expect(validateBitcoinAddress(addr).valid).toBe(false);
  });

  it("canonicalises bech32 to lower case but keeps base58 case", () => {
    expect(canonicalAddress("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4")).toBe("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(canonicalAddress(" 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa ")).toBe("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa");
  });

  it("encoders round-trip through the validator", () => {
    const h20 = new Uint8Array(20).fill(7);
    const h32 = new Uint8Array(32).fill(9);
    expect(validateBitcoinAddress(encodeBase58Address(0x00, h20))).toMatchObject({ valid: true, type: "p2pkh" });
    expect(validateBitcoinAddress(encodeBase58Address(0x05, h20))).toMatchObject({ valid: true, type: "p2sh" });
    expect(validateBitcoinAddress(encodeSegwitAddress("bc", 0, h20))).toMatchObject({ valid: true, type: "p2wpkh" });
    expect(validateBitcoinAddress(encodeSegwitAddress("bc", 1, h32))).toMatchObject({ valid: true, type: "p2tr" });
  });
});
