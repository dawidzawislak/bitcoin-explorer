import "server-only";
import { addressNodeId, type AddressCluster, type AddressInfo, type AddressLabel, type AddressNode, type ClusterAssignment, type Provenance } from "@/domain/models";
import { ChainDataRepository } from "@/server/db/chain-repository";
import { getDb } from "@/server/db/client";
import { getProviderManager } from "@/server/providers";
import type { AttemptRecord } from "@/server/providers/manager";
import { ProviderUnavailableError } from "@/server/providers/manager";
import { primaryLabel } from "@/domain/entities";
import { getLabelStore } from "@/server/labels";
import { applyLabelOverlay } from "@/server/labels/overlay";

export interface DataGap {
  capability: string;
  reason: string;
  attempts: AttemptRecord[];
}

export interface AddressDetails {
  node: AddressNode;
  info: { data: AddressInfo; provenance: Provenance } | null;
  clusters: ClusterAssignment[];
  labels: AddressLabel[];
  /** Data that could not be retrieved; the UI must show it as unknown, not as absent. */
  gaps: DataGap[];
}

function repo(): ChainDataRepository | null {
  const db = getDb();
  return db ? new ChainDataRepository(db) : null;
}

export function persist(task: (r: ChainDataRepository) => Promise<void>) {
  const r = repo();
  if (!r) return;
  task(r).catch((e) => console.error("[persist]", (e as Error).message));
}

function gapFrom(capability: string, e: unknown): DataGap {
  if (e instanceof ProviderUnavailableError) return { capability, reason: e.notFound ? "not_found" : "unavailable", attempts: e.attempts };
  return { capability, reason: (e as Error).message, attempts: [] };
}

/** Builds the AddressNode view from chain info + attribution data. */
export function toAddressNode(address: string, info: AddressInfo | null, clusters: ClusterAssignment[], labels: AddressLabel[]): AddressNode {
  const primary: AddressCluster | undefined = clusters[0]?.cluster;
  return {
    id: addressNodeId(info?.network ?? "mainnet", address),
    address,
    network: info?.network ?? "mainnet",
    clusterId: primary?.id ?? null,
    entityId: primaryLabel(labels)?.entityId ?? null,
    labels,
    balanceSats: info?.balanceSats ?? null,
    totalReceivedSats: info?.totalReceivedSats ?? null,
    totalSentSats: info?.totalSentSats ?? null,
    txCount: info?.txCount ?? null,
    mempoolBalanceDeltaSats: info?.mempoolBalanceDeltaSats ?? null,
    firstSeenAt: info?.firstSeenAt ?? null,
    lastSeenAt: info?.lastSeenAt ?? null,
  };
}

/**
 * Fetches chain info, clusters and labels in parallel. Partial failures are reported
 * as `gaps` instead of failing the request, except when the chain lookup fails AND
 * nothing else is known.
 */
export async function getAddressDetails(address: string, signal?: AbortSignal): Promise<AddressDetails> {
  const m = getProviderManager();
  const [infoR, clusterR, labelR] = await Promise.allSettled([
    m.getAddressInfo(address, signal),
    m.getWalletClusters(address, signal),
    m.getAddressLabels(address, signal),
  ]);
  const gaps: DataGap[] = [];
  const info = infoR.status === "fulfilled" ? { data: infoR.value.data, provenance: infoR.value.provenance } : null;
  if (infoR.status === "rejected") gaps.push(gapFrom("addressInfo", infoR.reason));
  const clusters = clusterR.status === "fulfilled" ? clusterR.value.assignments : [];
  if (clusterR.status === "rejected") gaps.push(gapFrom("walletCluster", clusterR.reason));
  const providerLabels = labelR.status === "fulfilled" ? labelR.value.labels : [];
  if (labelR.status === "rejected") gaps.push(gapFrom("addressLabels", labelR.reason));
  const store = getLabelStore();
  const [userLabels, verifications] = await Promise.all([store.userLabels(address), store.verifications(address)]);
  const labels = applyLabelOverlay(providerLabels, userLabels, verifications);

  if (!info && clusters.length === 0 && labels.length === 0 && infoR.status === "rejected") throw infoR.reason;

  if (info && !info.provenance.cached) persist((r) => r.upsertAddressInfo(info.data, info.provenance));
  for (const c of clusters) if (!c.provenance.cached) persist((r) => r.upsertClusterAssignment(c));
  if (providerLabels.some((l) => !l.provenance.cached)) persist((r) => r.upsertLabels(address, providerLabels));

  return { node: toAddressNode(address, info?.data ?? null, clusters, labels), info, clusters, labels, gaps };
}

export async function getAddressTransactions(
  address: string,
  options: { cursor?: string | null; limit?: number; includeMempool?: boolean },
  signal?: AbortSignal,
) {
  const r = await getProviderManager().getAddressTransactions(address, options, signal);
  if (!r.provenance.cached) persist((repo) => repo.upsertTransactions(r.data.transactions));
  return r;
}

export async function getTransaction(txid: string, signal?: AbortSignal) {
  const r = await getProviderManager().getTransaction(txid, signal);
  if (!r.provenance.cached) persist((repo) => repo.upsertTransactions([r.data]));
  return r;
}

/**
 * Provider labels + investigator labels/verifications. If providers fail but the investigator
 * has labelled the address, those labels are returned; otherwise the provider error propagates.
 */
export async function getMergedLabels(address: string, signal?: AbortSignal) {
  const store = getLabelStore();
  const [providerR, userLabels, verifications] = await Promise.all([
    getProviderManager()
      .getAddressLabels(address, signal)
      .then((r) => ({ ok: true as const, r }))
      .catch((e: unknown) => ({ ok: false as const, e })),
    store.userLabels(address),
    store.verifications(address),
  ]);
  if (!providerR.ok && userLabels.length === 0) throw providerR.e;
  const provider = providerR.ok ? providerR.r : { labels: [], attempts: [] };
  return { labels: applyLabelOverlay(provider.labels, userLabels, verifications), attempts: provider.attempts };
}
