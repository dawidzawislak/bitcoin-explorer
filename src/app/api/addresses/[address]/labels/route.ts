import { z } from "zod";
import { ENTITY_CATEGORIES } from "@/domain/models";
import { ApiError, handler, json, parseAddress } from "@/server/api/http";
import { getConfig } from "@/server/config";
import { getLabelStore } from "@/server/labels";
import { getMergedLabels } from "@/server/services/address-service";

type Ctx = { params: Promise<{ address: string }> };

/** Provider labels merged with investigator labels and verifications. */
export const GET = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const { labels, attempts } = await getMergedLabels(address, request.signal);
  return json({ address, labels, attempts, persistent: getLabelStore().persistent });
});

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  category: z.enum(ENTITY_CATEGORIES),
  note: z.string().trim().max(2000).optional(),
  /** Create the label already verified (the investigator has evidence). */
  verified: z.boolean().default(false),
});

/** Adds an investigator label (source "user"). */
export const POST = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const body = createBody.parse(await request.json().catch(() => ({})));
  const store = getLabelStore();
  const label = await store.addUserLabel(address, {
    name: body.name,
    category: body.category,
    note: body.note || null,
    verifiedBy: body.verified ? getConfig().INVESTIGATOR_ID : null,
  });
  return json({ label, persistent: store.persistent }, { status: 201 });
});

/** Removes an investigator label: `?name=…`. Provider labels cannot be deleted. */
export const DELETE = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const name = new URL(request.url).searchParams.get("name");
  if (!name) throw new ApiError(400, "missing_name", "Query parameter `name` is required");
  const removed = await getLabelStore().removeUserLabel(address, name);
  if (!removed) throw new ApiError(404, "not_found", "No user label with that name");
  return json({ removed: true });
});
