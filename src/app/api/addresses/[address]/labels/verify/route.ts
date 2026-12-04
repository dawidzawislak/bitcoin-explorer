import { z } from "zod";
import { ApiError, handler, json, parseAddress } from "@/server/api/http";
import { getConfig } from "@/server/config";
import { getLabelStore } from "@/server/labels";
import { getMergedLabels } from "@/server/services/address-service";

type Ctx = { params: Promise<{ address: string }> };

const body = z.object({
  source: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  verified: z.boolean(),
  note: z.string().trim().max(2000).optional(),
});

/**
 * Marks a label (provider or user) as verified/unverified by the investigator, with an
 * optional evidence note. The label must currently exist for the address.
 */
export const POST = handler(async (request: Request, { params }: Ctx) => {
  const address = parseAddress((await params).address);
  const b = body.parse(await request.json().catch(() => ({})));
  const { labels } = await getMergedLabels(address, request.signal);
  const label = labels.find((l) => l.source === b.source && l.name.toLowerCase() === b.name.toLowerCase());
  if (!label) throw new ApiError(404, "label_not_found", "This address has no such label");
  const verification = await getLabelStore().setVerification(address, {
    source: label.source,
    name: label.name,
    category: label.category,
    confidence: label.confidence,
    verified: b.verified,
    by: getConfig().INVESTIGATOR_ID,
    note: b.note || null,
  });
  return json({ verification, persistent: getLabelStore().persistent });
});
