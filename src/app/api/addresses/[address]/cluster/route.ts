import { handler, json, parseAddress } from "@/server/api/http";
import { getProviderManager } from "@/server/providers";

type Ctx = { params: Promise<{ address: string }> };

/** All cluster assignments for the address, one per cluster provider, each with provenance. */
export const GET = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const { assignments, attempts } = await getProviderManager().getWalletClusters(address, request.signal);
  return json({ address, assignments, attempts });
});
