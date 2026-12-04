import type { ProviderId } from "@/domain/models";
import type { AppConfig } from "@/server/config";
import { esploraBaseUrls, mockEnabled } from "@/server/config";
import type { Cache } from "@/server/infra/cache";
import type { RateLimiter } from "@/server/infra/rate-limiter";
import { BlockchairProvider } from "./adapters/blockchair";
import { EsploraProvider } from "./adapters/esplora";
import { TokenviewProvider } from "./adapters/tokenview";
import { WalletExplorerProvider } from "./adapters/walletexplorer";
import { ProviderManager } from "./manager";
import { MockProvider } from "./mock/mock-provider";
import { ProviderRegistry } from "./registry";
import type { Capability } from "./types";

/** Composition root: builds the registry and manager from configuration. Pure (no globals). */
export function buildProviderManager(config: AppConfig, deps: { cache: Cache; rateLimiter: RateLimiter }): ProviderManager {
  const registry = new ProviderRegistry();
  const rl = (rate: number) => ({ ratePerSecond: rate, burst: Math.max(1, Math.ceil(rate * 2)) });

  registry.register({
    provider: new TokenviewProvider({ apiKey: config.TOKENVIEW_API_KEY || "unset", baseUrl: config.TOKENVIEW_BASE_URL }),
    enabled: config.TOKENVIEW_ENABLED && config.TOKENVIEW_API_KEY.length > 0,
    rateLimit: rl(config.TOKENVIEW_RATE_PER_SEC),
  });
  registry.register({
    provider: new WalletExplorerProvider({
      baseUrl: config.WALLETEXPLORER_BASE_URL,
      caller: config.WALLETEXPLORER_CALLER,
      minRequestIntervalMs: Math.ceil(1000 / config.WALLETEXPLORER_RATE_PER_SEC),
    }),
    enabled: config.WALLETEXPLORER_ENABLED,
    rateLimit: rl(config.WALLETEXPLORER_RATE_PER_SEC),
  });
  // One provider instance per Esplora server (independent breaker/rate limit/health/provenance).
  const esploraIds: ProviderId[] = [];
  for (const baseUrl of esploraBaseUrls(config)) {
    const id = esploraInstanceId(baseUrl);
    if (esploraIds.includes(id)) continue;
    esploraIds.push(id);
    registry.register({
      provider: new EsploraProvider({ id, baseUrl, network: "mainnet" }),
      enabled: config.ESPLORA_ENABLED,
      rateLimit: rl(config.ESPLORA_RATE_PER_SEC),
    });
  }
  registry.register({
    provider: new BlockchairProvider({ baseUrl: config.BLOCKCHAIR_BASE_URL, apiKey: config.BLOCKCHAIR_API_KEY }),
    enabled: config.BLOCKCHAIR_ENABLED,
    rateLimit: rl(config.BLOCKCHAIR_RATE_PER_SEC),
  });
  registry.register({
    provider: new MockProvider({ latencyMs: 80 }),
    enabled: mockEnabled(config),
    rateLimit: { ratePerSecond: 1000, burst: 1000 },
  });

  // When the mock provider is enabled it must be routable, otherwise the UI's "mock data"
  // indicator would be wrong; it is appended as the last resort if not listed explicitly.
  const withMock = (list: typeof config.PROVIDER_PRIORITY_CHAIN) => (mockEnabled(config) && !list.includes("mock") ? [...list, "mock" as const] : list);
  // "esplora" in a priority list stands for all configured Esplora servers, in configured order.
  const expand = (list: ProviderId[]): ProviderId[] => list.flatMap((id) => (id === "esplora" ? esploraIds : [id]));
  const chain = expand(withMock(config.PROVIDER_PRIORITY_CHAIN));
  const attribution = expand(withMock(config.PROVIDER_PRIORITY_ATTRIBUTION));
  const priorities: Record<Capability, ProviderId[]> = {
    addressInfo: chain,
    addressTransactions: chain,
    transaction: chain,
    walletCluster: attribution,
    clusterAddresses: attribution,
    addressLabels: attribution,
  };

  return new ProviderManager(registry, deps.cache, deps.rateLimiter, {
    priorities,
    timeoutMs: config.PROVIDER_TIMEOUT_MS,
    maxRetries: config.PROVIDER_MAX_RETRIES,
    retryBaseDelayMs: config.PROVIDER_RETRY_BASE_DELAY_MS,
    rateLimitMaxWaitMs: config.PROVIDER_RATE_LIMIT_MAX_WAIT_MS,
    circuit: { failureThreshold: config.CIRCUIT_BREAKER_FAILURE_THRESHOLD, resetTimeoutMs: config.CIRCUIT_BREAKER_RESET_MS },
  });
}

/** `esplora@<host>` — stable id used in provenance, health and cursors. */
export function esploraInstanceId(baseUrl: string): ProviderId {
  try {
    return `esplora@${new URL(baseUrl).host}`;
  } catch {
    return `esplora@${baseUrl}`;
  }
}
