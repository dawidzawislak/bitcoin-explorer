import { describe, expect, it } from "vitest";
import { loadConfig } from "@/server/config";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { buildProviderManager } from "@/server/providers/factory";

const deps = () => ({ cache: new MemoryCache(), rateLimiter: new MemoryRateLimiter() });

describe("buildProviderManager", () => {
  it("keeps the mock provider routable when enabled but not listed in priorities", () => {
    const m = buildProviderManager(loadConfig({ USE_MOCK_PROVIDERS: "true", PROVIDER_PRIORITY_CHAIN: "esplora", PROVIDER_PRIORITY_ATTRIBUTION: "walletexplorer" }), deps());
    expect(m.describeRouting().transaction).toEqual(["mock"]);
    expect(m.describeRouting().walletCluster).toEqual(["mock"]);
  });

  it("routes keyless live providers in priority order without mock", () => {
    const m = buildProviderManager(
      loadConfig({ ESPLORA_ENABLED: "true", BLOCKCHAIR_ENABLED: "true", WALLETEXPLORER_ENABLED: "true", PROVIDER_PRIORITY_CHAIN: "esplora,blockchair", PROVIDER_PRIORITY_ATTRIBUTION: "walletexplorer" }),
      deps(),
    );
    expect(m.describeRouting().addressTransactions).toEqual(["esplora@blockstream.info", "esplora@mempool.space", "blockchair"]);
    expect(m.describeRouting().addressLabels).toEqual(["walletexplorer"]);
  });

  it("never enables Tokenview without an API key", () => {
    const m = buildProviderManager(loadConfig({ TOKENVIEW_ENABLED: "true", PROVIDER_PRIORITY_CHAIN: "tokenview" }), deps());
    expect(m.describeRouting().transaction).toEqual(["mock"]);
  });

  it("registers one instance per configured Esplora server, in order", () => {
    const m = buildProviderManager(
      loadConfig({ ESPLORA_ENABLED: "true", ESPLORA_BASE_URLS: "https://mempool.space/api, http://localhost:3002/api", PROVIDER_PRIORITY_CHAIN: "esplora" }),
      deps(),
    );
    expect(m.describeRouting().transaction).toEqual(["esplora@mempool.space", "esplora@localhost:3002"]);
    expect(m.getHealth().filter((h) => h.provider.startsWith("esplora@")).map((h) => h.displayName)).toEqual([
      "Esplora (mempool.space)",
      "Esplora (localhost:3002)",
    ]);
  });

  it("deprecated ESPLORA_BASE_URL replaces the list", () => {
    const m = buildProviderManager(loadConfig({ ESPLORA_ENABLED: "true", ESPLORA_BASE_URL: "https://blockstream.info/api", PROVIDER_PRIORITY_CHAIN: "esplora" }), deps());
    expect(m.describeRouting().transaction).toEqual(["esplora@blockstream.info"]);
  });
});
