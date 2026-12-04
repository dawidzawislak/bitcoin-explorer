import { handler, json, parseAddress } from "@/server/api/http";
import { getAddressDetails } from "@/server/services/address-service";

type Ctx = { params: Promise<{ address: string }> };

export const GET = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  return json(await getAddressDetails(address, request.signal));
});
