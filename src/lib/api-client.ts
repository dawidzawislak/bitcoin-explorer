import type { AddressTransactionsPage, BitcoinTransaction, ClusterAddressesPage, Provenance } from "@/domain/models";
import type { Wire } from "@/domain/serialization";
import type { AttemptRecord } from "@/server/providers/manager";
import type { ProviderHealth, Capability } from "@/server/providers/types";
import type { AddressDetails } from "@/server/services/address-service";
import type { ConsistencyIssue } from "@/server/providers/normalization";
import type { ExploreRequestBody } from "@/server/api/schemas";
import type { ExploreResult } from "@/server/services/explore-service";
import type { TraceRequestBody } from "@/server/api/schemas";
import type { JobRecord } from "@/server/jobs/job-runner";
import type { TraceResult } from "@/server/tracing/engine";

export type WireTraceResult = Wire<TraceResult>;
import type { ProjectSummary, SnapshotSummary } from "@/server/db/project-repository";
import type { InvestigationFileV1 } from "@/features/export/investigation-file";
export type { ProjectSummary, SnapshotSummary };
export type JobStatusResponse = Omit<JobRecord, "result"> & { hasResult: boolean };

export type WireExploreResult = Wire<ExploreResult>;

/** Wire (JSON) shapes returned by the API — satoshi values are decimal strings. */
export type WireAddressDetails = Wire<AddressDetails>;
export type WireTransaction = Wire<BitcoinTransaction>;
export type WireTxPage = Wire<AddressTransactionsPage> & { provenance: Provenance; attempts: AttemptRecord[] };
export type WireTxResponse = { transaction: WireTransaction; provenance: Provenance; attempts: AttemptRecord[]; issues: ConsistencyIssue[] };
export type WireClusterAddresses = Wire<ClusterAddressesPage> & { provenance: Provenance };
export type ProvidersHealthResponse = { providers: ProviderHealth[]; routing: Record<Capability, string[]> };

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error ?? {};
    throw new ApiClientError(res.status, err.code ?? "http_error", err.message ?? `HTTP ${res.status}`, err.details);
  }
  return body as T;
}

const enc = encodeURIComponent;

export const api = {
  addAddress: (address: string, signal?: AbortSignal) =>
    request<WireAddressDetails>("/api/addresses", { method: "POST", body: JSON.stringify({ address }), signal }),
  getAddress: (address: string, signal?: AbortSignal) => request<WireAddressDetails>(`/api/addresses/${enc(address)}`, { signal }),
  getAddressTransactions: (
    address: string,
    opts: { cursor?: string | null; limit?: number; includeMempool?: boolean } = {},
    signal?: AbortSignal,
  ) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.includeMempool === false) q.set("includeMempool", "false");
    return request<WireTxPage>(`/api/addresses/${enc(address)}/transactions?${q}`, { signal });
  },
  getTransaction: (txid: string, signal?: AbortSignal) => request<WireTxResponse>(`/api/transactions/${enc(txid)}`, { signal }),
  getClusterAddresses: (clusterId: string, signal?: AbortSignal) =>
    request<WireClusterAddresses>(`/api/clusters/${enc(clusterId)}/addresses`, { signal }),
  addLabel: (address: string, body: { name: string; category: string; note?: string; verified?: boolean }) =>
    request<{ persistent: boolean }>(`/api/addresses/${enc(address)}/labels`, { method: "POST", body: JSON.stringify(body) }),
  removeLabel: (address: string, name: string) =>
    request<{ removed: boolean }>(`/api/addresses/${enc(address)}/labels?name=${enc(name)}`, { method: "DELETE" }),
  verifyLabel: (address: string, body: { source: string; name: string; verified: boolean; note?: string }) =>
    request<{ persistent: boolean }>(`/api/addresses/${enc(address)}/labels/verify`, { method: "POST", body: JSON.stringify(body) }),
  explore: (body: ExploreRequestBody, signal?: AbortSignal) =>
    request<WireExploreResult>("/api/graph/explore", { method: "POST", body: JSON.stringify(body), signal }),
  attribution: (addresses: string[], signal?: AbortSignal) =>
    request<{
      results: Record<string, { clusters: WireAddressDetails["clusters"]; labels: WireAddressDetails["labels"]; entityId: string | null; error: string | null }>;
      prefetch: { requested: number; fetched: number; alreadyCached: number };
    }>("/api/attribution", { method: "POST", body: JSON.stringify({ addresses }), signal }),
  listProjects: () => request<{ projects: ProjectSummary[] }>("/api/projects"),
  createProject: (name: string, description?: string) =>
    request<{ project: ProjectSummary }>("/api/projects", { method: "POST", body: JSON.stringify({ name, description }) }),
  getProject: (id: string) => request<{ project: ProjectSummary & { snapshots: SnapshotSummary[] } }>(`/api/projects/${enc(id)}`),
  deleteProject: (id: string) => request<{ deleted: boolean }>(`/api/projects/${enc(id)}`, { method: "DELETE" }),
  saveSnapshot: (projectId: string, name: string, state: InvestigationFileV1) =>
    request<{ snapshot: SnapshotSummary }>(`/api/projects/${enc(projectId)}/snapshots`, { method: "POST", body: JSON.stringify({ name, state }) }),
  autosave: (projectId: string, state: InvestigationFileV1) =>
    request<{ snapshot: SnapshotSummary }>(`/api/projects/${enc(projectId)}/autosave`, { method: "PUT", body: JSON.stringify({ state }) }),
  getSnapshot: (projectId: string, snapshotId: string) =>
    request<{ name: string; createdAt: number; state: unknown }>(`/api/projects/${enc(projectId)}/snapshots/${enc(snapshotId)}`),
  deleteSnapshot: (projectId: string, snapshotId: string) =>
    request<{ deleted: boolean }>(`/api/projects/${enc(projectId)}/snapshots/${enc(snapshotId)}`, { method: "DELETE" }),
  startTrace: (body: TraceRequestBody) => request<{ jobId: string; status: string }>("/api/graph/trace", { method: "POST", body: JSON.stringify(body) }),
  getJob: (id: string, signal?: AbortSignal) => request<JobStatusResponse>(`/api/jobs/${enc(id)}`, { signal }),
  cancelJob: (id: string) => request<{ accepted: boolean; status: string }>(`/api/jobs/${enc(id)}/cancel`, { method: "POST" }),
  getJobResult: (id: string) => request<{ jobId: string; status: string; result: WireTraceResult }>(`/api/jobs/${enc(id)}/result`),
  providersHealth: (probe = false) => request<ProvidersHealthResponse>(`/api/providers/health${probe ? "?probe=true" : ""}`),
};
