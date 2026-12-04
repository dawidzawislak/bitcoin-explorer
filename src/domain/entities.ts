/**
 * Entities are WHO an address is attributed to (e.g. "Bitstamp"), derived from labels.
 * Clusters are WHICH addresses a heuristic groups together. The two are deliberately
 * separate: a cluster may have no entity, an entity may span several clusters, and
 * neither is a verified identity unless an investigator verified the label.
 */
import type { AddressLabel, Entity, EntityCategory } from "./models";

/** Normalises a label name into a stable entity key ("Bitstamp.net" ≈ "bitstamp.net"). */
export function entityKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9 ._-]/g, "");
}

export function entityIdForName(name: string): string {
  return `entity:${entityKey(name)}`;
}

/** Ranks labels: verified first, then user-asserted, then confidence. */
export function rankLabels(labels: readonly AddressLabel[]): AddressLabel[] {
  return [...labels].sort((a, b) => {
    if ((a.verifiedAt !== null) !== (b.verifiedAt !== null)) return a.verifiedAt !== null ? -1 : 1;
    if ((a.source === "user") !== (b.source === "user")) return a.source === "user" ? -1 : 1;
    return b.confidence - a.confidence;
  });
}

/** The label that represents the address's entity (or null if unlabelled). */
export function primaryLabel(labels: readonly AddressLabel[]): AddressLabel | null {
  return rankLabels(labels)[0] ?? null;
}

export interface EntitySummary extends Entity {
  verified: boolean;
  sources: string[];
  addresses: string[];
}

/** Groups addresses by entity, using each address's primary label. */
export function deriveEntities(labelsByAddress: Readonly<Record<string, readonly AddressLabel[]>>): EntitySummary[] {
  const map = new Map<string, EntitySummary & { best: AddressLabel }>();
  for (const [address, labels] of Object.entries(labelsByAddress)) {
    const label = primaryLabel(labels);
    if (!label) continue;
    const id = label.entityId ?? entityIdForName(label.name);
    const e = map.get(id);
    const sources = new Set(labels.filter((l) => (l.entityId ?? entityIdForName(l.name)) === id).map((l) => l.source));
    if (!e) {
      map.set(id, { id, name: label.name, category: label.category, verified: label.verifiedAt !== null, sources: [...sources], addresses: [address], best: label });
    } else {
      e.addresses.push(address);
      e.sources = [...new Set([...e.sources, ...sources])];
      e.verified ||= label.verifiedAt !== null;
      if (rankLabels([label, e.best])[0] === label) {
        e.best = label;
        e.name = label.name;
        e.category = label.category as EntityCategory;
      }
    }
  }
  return [...map.values()]
    .map((e) => ({ id: e.id, name: e.name, category: e.category, verified: e.verified, sources: e.sources, addresses: e.addresses })).sort((a, b) => b.addresses.length - a.addresses.length || a.name.localeCompare(b.name));
}
