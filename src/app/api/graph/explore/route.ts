import { exploreRequestSchema } from "@/server/api/schemas";
import { handler, json, parseAddress } from "@/server/api/http";
import { getProviderManager } from "@/server/providers";
import { getMergedLabels, persist } from "@/server/services/address-service";
import { exploreAddress } from "@/server/services/explore-service";

/**
 * Expands one address: returns matching transactions (full vin/vout) in the requested
 * direction plus counterparties. Bounded by maxTransactions and a provider page budget.
 */
export const POST = handler(async (request: Request) => {
  const body = exploreRequestSchema.parse(await request.json().catch(() => ({})));
  const address = parseAddress(body.address);
  const manager = getProviderManager();
  const result = await exploreAddress(
    {
      getAddressTransactions: manager.getAddressTransactions.bind(manager),
      // Known-entity exclusion also honours investigator labels.
      getAddressLabels: getMergedLabels,
    },
    {
      address,
      direction: body.direction,
      maxTransactions: body.maxTransactions,
      excludeKnownEntities: body.excludeKnownEntities,
      filters: {
        dateFrom: body.dateFrom,
        dateTo: body.dateTo,
        minAmountSats: body.minAmountSats,
        maxAmountSats: body.maxAmountSats,
        minConfirmations: body.minConfirmations,
        includeMempool: body.includeMempool,
      },
    },
    // Up to 8 pages per exploration: wait a bit for rate-limit tokens rather than failing over.
    { signal: request.signal, rateLimitWaitMs: 10_000 },
  );
  if (result.transactions.length) persist((r) => r.upsertTransactions(result.transactions));
  return json(result);
});
