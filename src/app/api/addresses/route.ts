import { z } from "zod";
import { handler, json, parseAddress } from "@/server/api/http";
import { getAddressDetails } from "@/server/services/address-service";

const body = z.object({ address: z.string().min(1).max(100) });

/** Adds (resolves) an address: validates it and returns details with provenance and data gaps. */
export const POST = handler(async (request: Request) => {
  const { address: raw } = body.parse(await request.json().catch(() => ({})));
  const address = parseAddress(raw);
  return json(await getAddressDetails(address, request.signal), { status: 200 });
});
