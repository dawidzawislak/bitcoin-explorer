import { z } from "zod";
import { handler, json, parseAddress } from "@/server/api/http";
import { getAddressTransactions } from "@/server/services/address-service";

type Ctx = { params: Promise<{ address: string }> };

const query = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  includeMempool: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export const GET = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const q = query.parse(Object.fromEntries(new URL(request.url).searchParams));
  const r = await getAddressTransactions(address, q, request.signal);
  return json({ ...r.data, provenance: r.provenance, attempts: r.attempts });
});
