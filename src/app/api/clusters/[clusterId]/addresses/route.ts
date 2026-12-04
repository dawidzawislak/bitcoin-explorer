import { z } from "zod";
import { ApiError, handler, json } from "@/server/api/http";
import { getProviderManager } from "@/server/providers";

type Ctx = { params: Promise<{ clusterId: string }> };

const query = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});

/** Addresses of a provider cluster. `clusterId` is the local id, e.g. `walletexplorer:00000e7158503ed8`. */
export const GET = handler(async (request: Request, { params }: Ctx) => {
  const clusterId = decodeURIComponent((await params).clusterId);
  if (!/^[a-z]+:[A-Za-z0-9._-]{1,100}$/.test(clusterId)) throw new ApiError(400, "invalid_cluster_id", "Invalid cluster id");
  const q = query.parse(Object.fromEntries(new URL(request.url).searchParams));
  const r = await getProviderManager().getClusterAddresses(clusterId, q, request.signal);
  if (!r.data) throw new ApiError(404, "not_found", "Cluster not found");
  return json({ ...r.data, provenance: r.provenance });
});
