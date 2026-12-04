import type { EntityCategory } from "./models";

/**
 * Deterministic cluster colours: the same cluster id always maps to the same colour,
 * across sessions and machines (FNV-1a hash → hue on a fixed lightness/chroma band
 * that stays readable on the dark theme). Unknown clusters use a neutral grey.
 */

export const NEUTRAL_CLUSTER_COLOR = "hsl(220 9% 46%)";

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function clusterColor(clusterId: string | null | undefined): string {
  if (!clusterId) return NEUTRAL_CLUSTER_COLOR;
  const h = fnv1a32(clusterId);
  // Golden-angle spread on the hue plus small saturation/lightness variation.
  const hue = Math.round(((h % 360) * 137.508) % 360);
  const sat = 60 + ((h >>> 9) % 20); // 60-79%
  const light = 52 + ((h >>> 17) % 12); // 52-63%
  return `hsl(${hue} ${sat}% ${light}%)`;
}

/** Visual indicator per entity category (icon key + accent colour). */
export const ENTITY_CATEGORY_STYLE: Record<EntityCategory, { label: string; icon: string; color: string }> = {
  exchange: { label: "Exchange", icon: "landmark", color: "#38bdf8" },
  service: { label: "Service", icon: "server", color: "#a78bfa" },
  mining_pool: { label: "Mining pool", icon: "pickaxe", color: "#facc15" },
  known_wallet: { label: "Known wallet", icon: "wallet", color: "#4ade80" },
  mixer: { label: "Mixer", icon: "shuffle", color: "#f87171" },
  gambling: { label: "Gambling", icon: "dice-5", color: "#fb923c" },
  marketplace: { label: "Marketplace", icon: "store", color: "#f472b6" },
  other: { label: "Other entity", icon: "tag", color: "#94a3b8" },
};
