import { z } from "zod";
import { primaryLabel } from "@/domain/entities";
import { ApiError, handler, json, parseAddress } from "@/server/api/http";
import { getProviderManager } from "@/server/providers";
import { getMergedLabels } from "@/server/services/address-service";

const body = z.object({ addresses: z.array(z.string().min(1).max(100)).min(1).max(500) });

/**
 * Clusters + labels (provider + investigator) for many addresses at once. Uses the provider
 * batch endpoint where available (WalletExplorer: 100 addresses per request), then serves each
 * address from cache. Chain data (balances) is not included — fetch it per address.
 */
export const POST = handler(async (request: Request) => {
  const b = body.parse(await request.json().catch(() => ({})));
  const addresses = [...new Set(b.addresses.map(parseAddress))];
  if (addresses.length === 0) throw new ApiError(400, "no_addresses", "No valid addresses");
  const m = getProviderManager();
  const prefetch = await m.prefetchAttribution(addresses, request.signal);
  const results: Record<string, { clusters: unknown[]; labels: unknown[]; entityId: string | null; error: string | null }> = {};
  for (const a of addresses) {
    const [c, l] = await Promise.allSettled([m.getWalletClusters(a, request.signal), getMergedLabels(a, request.signal)]);
    const labels = l.status === "fulfilled" ? l.value.labels : [];
    results[a] = {
      clusters: c.status === "fulfilled" ? c.value.assignments : [],
      labels,
      entityId: primaryLabel(labels)?.entityId ?? null,
      error: c.status === "rejected" || l.status === "rejected" ? "attribution lookup failed" : null,
    };
  }
  return json({ results, prefetch });
});
