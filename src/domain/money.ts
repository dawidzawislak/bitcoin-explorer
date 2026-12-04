/**
 * Monetary helpers. All amounts in the domain are integer satoshis (`bigint`).
 * Floating point is never used for arithmetic; provider values that arrive as
 * BTC decimals (strings or JSON numbers) are converted via exact decimal parsing.
 */

export type Sats = bigint;

export const SATS_PER_BTC = 100_000_000n;
/** 21M BTC — anything above is certainly a parsing error. */
export const MAX_SUPPLY_SATS = 21_000_000n * SATS_PER_BTC;

export class AmountParseError extends Error {
  constructor(input: unknown, reason: string) {
    super(`Cannot parse BTC amount ${JSON.stringify(input)}: ${reason}`);
    this.name = "AmountParseError";
  }
}

const DECIMAL_RE = /^([+-])?(\d+)?(?:\.(\d*))?(?:e([+-]?\d+))?$/i;

/**
 * Converts a BTC amount expressed as a decimal string or JS number to satoshis.
 *
 * - Strings are parsed exactly (`"0.07920632"` → `7920632n`).
 * - Numbers are first rendered with `String(n)`, which yields the shortest
 *   round-trip representation (e.g. `6e-6` → `"0.000006"` handled via exponent),
 *   then parsed exactly. This is safe for any value with ≤ 8 decimals that was
 *   itself produced from a satoshi integer.
 * - More than 8 significant decimal places is rejected (sub-satoshi precision
 *   means the source is not what we think it is).
 */
export function btcToSats(input: string | number): Sats {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new AmountParseError(input, "not finite");
    input = String(input);
  }
  const trimmed = input.trim();
  const m = DECIMAL_RE.exec(trimmed);
  if (!m || (m[2] === undefined && m[3] === undefined)) {
    throw new AmountParseError(input, "not a decimal number");
  }
  const sign = m[1] === "-" ? -1n : 1n;
  let intPart = m[2] ?? "0";
  let fracPart = m[3] ?? "";
  const exp = m[4] ? parseInt(m[4], 10) : 0;

  // Apply exponent by shifting the decimal point.
  if (exp > 0) {
    const shift = fracPart.slice(0, exp).padEnd(exp, "0");
    intPart = intPart + shift;
    fracPart = fracPart.slice(exp);
  } else if (exp < 0) {
    const n = -exp;
    const padded = intPart.padStart(n + 1, "0");
    fracPart = padded.slice(padded.length - n) + fracPart;
    intPart = padded.slice(0, padded.length - n);
  }

  const significantFrac = fracPart.replace(/0+$/, "");
  if (significantFrac.length > 8) {
    throw new AmountParseError(input, "more than 8 decimal places (sub-satoshi precision)");
  }
  const sats = BigInt(intPart || "0") * SATS_PER_BTC + BigInt(significantFrac.padEnd(8, "0") || "0");
  if (sats > MAX_SUPPLY_SATS) throw new AmountParseError(input, "exceeds maximum supply");
  return sign * sats;
}

/** Parses a satoshi integer that may come as number or string. */
export function toSats(input: string | number | bigint): Sats {
  if (typeof input === "bigint") return input;
  if (typeof input === "number") {
    if (!Number.isSafeInteger(input)) throw new AmountParseError(input, "not a safe integer satoshi value");
    return BigInt(input);
  }
  if (!/^-?\d+$/.test(input.trim())) throw new AmountParseError(input, "not an integer satoshi string");
  return BigInt(input.trim());
}

/** Formats satoshis as a BTC decimal string with exactly 8 decimals. */
export function formatBtc(sats: Sats): string {
  const negative = sats < 0n;
  const abs = negative ? -sats : sats;
  const whole = abs / SATS_PER_BTC;
  const frac = (abs % SATS_PER_BTC).toString().padStart(8, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function sumSats(values: Iterable<Sats>): Sats {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}
