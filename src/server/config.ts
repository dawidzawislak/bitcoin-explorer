import { z } from "zod";
import type { ProviderId } from "@/domain/models";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");
const int = (def: number) => z.coerce.number().int().positive().default(def);
const num = (def: number) => z.coerce.number().positive().default(def);
const providerList = (def: string) =>
  z
    .string()
    .default(def)
    .transform((s) =>
      s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(["tokenview", "walletexplorer", "esplora", "blockchair", "mock"])));

/**
 * Server-side environment configuration. Never import from client components:
 * it contains API keys.
 */
export const envSchema = z.object({
  /** Serve everything from fixtures (no external calls). Defaults to true when no providers are enabled. */
  USE_MOCK_PROVIDERS: bool,

  // Chain data (Tokenview primary)
  TOKENVIEW_ENABLED: bool,
  TOKENVIEW_API_KEY: z.string().default(""),
  TOKENVIEW_BASE_URL: z.url().default("https://services.tokenview.io/vipapi"),
  TOKENVIEW_RATE_PER_SEC: num(2),

  // Clustering & labels (WalletExplorer primary) — configured independently from Tokenview.
  WALLETEXPLORER_ENABLED: bool,
  WALLETEXPLORER_BASE_URL: z.url().default("https://www.walletexplorer.com/api/1"),
  WALLETEXPLORER_CALLER: z.string().optional(),
  WALLETEXPLORER_RATE_PER_SEC: num(1),

  ESPLORA_ENABLED: bool,
  /**
   * Comma-separated Esplora-compatible MAINNET servers, tried in order (each is a separate
   * provider instance with its own circuit breaker, rate limit and health).
   */
  ESPLORA_BASE_URLS: z
    .string()
    .default("https://blockstream.info/api,https://mempool.space/api")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.url()).min(1)),
  /** Deprecated single-server form; when set it replaces ESPLORA_BASE_URLS. */
  ESPLORA_BASE_URL: z.url().optional(),
  ESPLORA_RATE_PER_SEC: num(5),

  BLOCKCHAIR_ENABLED: bool,
  BLOCKCHAIR_API_KEY: z.string().optional(),
  BLOCKCHAIR_BASE_URL: z.url().default("https://api.blockchair.com/bitcoin"),
  BLOCKCHAIR_RATE_PER_SEC: num(0.5),

  /** Order for chain data (addressInfo, addressTransactions, transaction). */
  PROVIDER_PRIORITY_CHAIN: providerList("tokenview,esplora,blockchair,walletexplorer,mock"),
  /** Order for attribution data (walletCluster, clusterAddresses, addressLabels). */
  PROVIDER_PRIORITY_ATTRIBUTION: providerList("walletexplorer,mock"),

  PROVIDER_TIMEOUT_MS: int(10_000),
  PROVIDER_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  PROVIDER_RETRY_BASE_DELAY_MS: int(300),
  PROVIDER_RATE_LIMIT_MAX_WAIT_MS: int(2_000),
  CIRCUIT_BREAKER_FAILURE_THRESHOLD: int(5),
  CIRCUIT_BREAKER_RESET_MS: int(30_000),

  /** Per-client API rate limit (requests/sec, burst). */
  API_RATE_PER_SEC: num(10),
  API_RATE_BURST: int(30),

  /** How long WalletExplorer clusters/labels are kept in the persistent PostgreSQL cache. */
  ATTRIBUTION_CACHE_DAYS: num(7),

  /** Recorded as `verifiedBy` on label verifications (no auth yet — single investigator). */
  INVESTIGATOR_ID: z.string().min(1).default("investigator"),

  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
});

export type AppConfig = z.infer<typeof envSchema>;

/** Effective list of Esplora servers (honours the deprecated single-URL variable). */
export function esploraBaseUrls(c: AppConfig): string[] {
  return c.ESPLORA_BASE_URL ? [c.ESPLORA_BASE_URL] : c.ESPLORA_BASE_URLS;
}

let cached: AppConfig | null = null;

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const r = envSchema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${msg}`);
  }
  return r.data;
}

export function getConfig(): AppConfig {
  return (cached ??= loadConfig());
}

/** Whether the mock provider should be enabled given the config. */
export function mockEnabled(c: AppConfig): boolean {
  return c.USE_MOCK_PROVIDERS || !anyRealProviderEnabled(c);
}

/** Tokenview only counts when it has an API key (it is never registered as enabled without one). */
export function anyRealProviderEnabled(c: AppConfig): boolean {
  return (c.TOKENVIEW_ENABLED && c.TOKENVIEW_API_KEY.length > 0) || c.WALLETEXPLORER_ENABLED || c.ESPLORA_ENABLED || c.BLOCKCHAIR_ENABLED;
}

export type { ProviderId };
