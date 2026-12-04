import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  // One dev server compiling on demand: parallel workers race hydration on cold start.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 } } }],
  webServer: {
    // E2E always runs against the deterministic mock provider (no external API calls).
    command: `pnpm exec next dev --port ${PORT}`,
    url: `http://localhost:${PORT}/api/providers/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      USE_MOCK_PROVIDERS: "true",
      TOKENVIEW_ENABLED: "false",
      WALLETEXPLORER_ENABLED: "false",
      ESPLORA_ENABLED: "false",
      BLOCKCHAIR_ENABLED: "false",
      PROVIDER_PRIORITY_CHAIN: "mock",
      PROVIDER_PRIORITY_ATTRIBUTION: "mock",
      // Project/snapshot tests need PostgreSQL: E2E_DATABASE_URL=postgres://… pnpm test:e2e
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? "",
      REDIS_URL: "",
      API_RATE_PER_SEC: "100",
      API_RATE_BURST: "200",
    },
  },
});
