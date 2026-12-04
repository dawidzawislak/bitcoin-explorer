import { handler, json, txidSchema } from "@/server/api/http";
import { normalization } from "@/server/providers/normalization";
import { getTransaction } from "@/server/services/address-service";

type Ctx = { params: Promise<{ txid: string }> };

export const GET = handler(async (request: Request, { params }: Ctx) => {
  const txid = txidSchema.parse((await params).txid);
  const r = await getTransaction(txid, request.signal);
  return json({ transaction: r.data, provenance: r.provenance, attempts: r.attempts, issues: normalization.checkTransaction(r.data) });
});
