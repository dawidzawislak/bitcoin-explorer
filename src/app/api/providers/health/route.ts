import { handler, json } from "@/server/api/http";
import { getProviderManager } from "@/server/providers";

/** Provider health. `?probe=true` actively checks every enabled provider. */
export const GET = handler(async (request: Request) => {
  const m = getProviderManager();
  const probe = new URL(request.url).searchParams.get("probe") === "true";
  const providers = probe ? await m.probeAll() : m.getHealth();
  return json({ providers, routing: m.describeRouting() });
});
