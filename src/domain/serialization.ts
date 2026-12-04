/**
 * JSON transport for domain objects containing `bigint` satoshi values.
 *
 * - API responses encode bigint as decimal strings (`Wire<T>` describes the shape).
 * - The cache uses a tagged encoding (`{"$sats":"123"}`) so values round-trip exactly.
 */

/** Recursively maps `bigint` → `string` to describe JSON wire shapes. */
export type Wire<T> = T extends bigint
  ? string
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

/** JSON.stringify replacer for API output: bigint → decimal string. */
export function wireReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export function toWire<T>(value: T): Wire<T> {
  return JSON.parse(JSON.stringify(value, wireReplacer)) as Wire<T>;
}

const TAG = "$sats";

/** Lossless encoding (used for cache). */
export function encodeTagged(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? { [TAG]: v.toString() } : v));
}

export function decodeTagged<T>(text: string): T {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === TAG && typeof v[TAG] === "string") return BigInt(v[TAG]);
    }
    return v;
  }) as T;
}
