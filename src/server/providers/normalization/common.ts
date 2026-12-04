import type { z } from "zod";
import { validateBitcoinAddress } from "@/domain/address";
import type { Provenance, ProviderId } from "@/domain/models";
import { ProviderError } from "../types";

export function parseRaw<S extends z.ZodType>(provider: ProviderId, schema: S, raw: unknown, what: string): z.infer<S> {
  const r = schema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new ProviderError(provider, "bad_response", `unexpected ${what} shape at ${issue?.path.join(".") || "<root>"}: ${issue?.message}`);
  }
  return r.data;
}

export function reportedProvenance(provider: ProviderId, resource: string | undefined, fetchedAt: number): Provenance {
  return { provider, kind: "reported", fetchedAt, cached: false, resource };
}

/** Returns canonical address, or null for missing / non-standard / unparseable scripts. */
export function normalizeAddressField(value: string | null | undefined): string | null {
  if (!value) return null;
  const r = validateBitcoinAddress(value);
  return r.valid ? r.address : null;
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
