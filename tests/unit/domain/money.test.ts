import { describe, expect, it } from "vitest";
import { AmountParseError, btcToSats, formatBtc, toSats } from "@/domain/money";

describe("btcToSats", () => {
  it.each([
    ["0.07920632", 7_920_632n],
    ["1", 100_000_000n],
    ["0.0006", 60_000n],
    ["21000000", 2_100_000_000_000_000n],
    ["-0.07920632", -7_920_632n],
    [".5", 50_000_000n],
    ["0.10000000", 10_000_000n],
  ])("parses string %s exactly", (input, expected) => {
    expect(btcToSats(input)).toBe(expected);
  });

  it.each([
    [0.1, 10_000_000n],
    [1.19570589, 119_570_589n],
    [6.0e-6, 600n],
    [1e-8, 1n],
    [0.3, 30_000_000n], // 0.1+0.2 style float traps do not apply: parsed from shortest repr
    [13.4195456, 1_341_954_560n],
  ])("parses JSON number %s without float error", (input, expected) => {
    expect(btcToSats(input)).toBe(expected);
  });

  it("rejects sub-satoshi precision", () => {
    expect(() => btcToSats("0.000000001")).toThrow(AmountParseError);
  });
  it("rejects garbage and amounts above supply", () => {
    expect(() => btcToSats("abc")).toThrow(AmountParseError);
    expect(() => btcToSats("21000000.00000001")).toThrow(AmountParseError);
    expect(() => btcToSats(Number.NaN)).toThrow(AmountParseError);
  });
});

describe("toSats / formatBtc", () => {
  it("accepts integer sats only", () => {
    expect(toSats(1234)).toBe(1234n);
    expect(toSats("5000000000")).toBe(5_000_000_000n);
    expect(() => toSats(1.5)).toThrow();
    expect(() => toSats("1.5")).toThrow();
  });
  it("formats with 8 decimals", () => {
    expect(formatBtc(7_920_632n)).toBe("0.07920632");
    expect(formatBtc(-150_000_000n)).toBe("-1.50000000");
    expect(formatBtc(0n)).toBe("0.00000000");
  });
});
