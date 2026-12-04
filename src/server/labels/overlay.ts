import { entityIdForName, rankLabels } from "@/domain/entities";
import type { AddressLabel } from "@/domain/models";

export interface Verification {
  source: string;
  name: string;
  verifiedAt: number | null;
  verifiedBy: string | null;
  note: string | null;
}

export const labelKey = (source: string, name: string) => `${source}|${name.toLowerCase()}`;

/**
 * Merges provider labels with investigator data:
 * - user labels are added (source "user"),
 * - verifications/notes are applied to matching labels by (source, name),
 * - every label gets its entityId; result is ranked (verified > user > confidence).
 * Pure: provider data is never mutated, so cached provider responses stay untouched.
 */
export function applyLabelOverlay(
  providerLabels: readonly AddressLabel[],
  userLabels: readonly AddressLabel[],
  verifications: readonly Verification[],
): AddressLabel[] {
  const byKey = new Map(verifications.map((v) => [labelKey(v.source, v.name), v]));
  const merged = [...providerLabels, ...userLabels].map((l) => {
    const v = byKey.get(labelKey(l.source, l.name));
    return {
      ...l,
      verifiedAt: v ? v.verifiedAt : l.verifiedAt,
      verifiedBy: v ? v.verifiedBy : (l.verifiedBy ?? null),
      note: v?.note ?? l.note ?? null,
      entityId: l.entityId ?? entityIdForName(l.name),
    };
  });
  return rankLabels(merged);
}
