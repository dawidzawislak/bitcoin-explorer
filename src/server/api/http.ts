import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { validateBitcoinAddress } from "@/domain/address";
import { wireReplacer } from "@/domain/serialization";
import { getConfig } from "@/server/config";
import { MemoryRateLimiter, type RateLimiter, RedisRateLimiter } from "@/server/infra/rate-limiter";
import { getRedis } from "@/server/infra/redis";
import { ProviderUnavailableError } from "@/server/providers/manager";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** JSON response with bigint → decimal string. */
export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data, wireReplacer), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...init.headers },
  });
}

export function errorResponse(e: unknown): Response {
  // Client went away (navigation / abort): nothing to report.
  if (e instanceof Error && (e.name === "ResponseAborted" || e.name === "AbortError")) {
    return new Response(null, { status: 499 });
  }
  if (e instanceof ApiError) return json({ error: { code: e.code, message: e.message, details: e.details } }, { status: e.status });
  if (e instanceof z.ZodError) {
    return json({ error: { code: "validation_error", message: "Invalid request", details: z.treeifyError(e) } }, { status: 400 });
  }
  if (e instanceof ProviderUnavailableError) {
    return json(
      { error: { code: e.notFound ? "not_found" : "provider_unavailable", message: e.message, details: { attempts: e.attempts } } },
      { status: e.notFound ? 404 : 502 },
    );
  }
  console.error("[api] unhandled error", e);
  return json({ error: { code: "internal_error", message: "Internal server error" } }, { status: 500 });
}

/** Validates and canonicalises a Bitcoin address path/body parameter. */
export function parseAddress(raw: string): string {
  const r = validateBitcoinAddress(decodeURIComponent(raw));
  if (!r.valid) throw new ApiError(400, "invalid_address", `Invalid Bitcoin address: ${r.reason}`);
  if (r.network !== "mainnet") throw new ApiError(400, "unsupported_network", "Only mainnet addresses are supported by the configured providers");
  return r.address;
}

export const txidSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, "txid must be 64 hex characters")
  .transform((s) => s.toLowerCase());

let limiter: RateLimiter | null = null;

/** Per-client token bucket (keyed by forwarded IP). Throws 429 when exceeded. */
export async function enforceClientRateLimit(request: Request, cost = "default"): Promise<void> {
  const config = getConfig();
  if (!limiter) {
    const redis = getRedis();
    limiter = redis ? new RedisRateLimiter(redis, "bfe:rl:client:") : new MemoryRateLimiter();
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  const d = await limiter.tryAcquire(`${cost}:${ip}`, { ratePerSecond: config.API_RATE_PER_SEC, burst: config.API_RATE_BURST });
  if (!d.allowed) throw new ApiError(429, "rate_limited", "Too many requests", { retryAfterMs: d.retryAfterMs });
}

/** Wraps a route handler with rate limiting and uniform error handling. */
export function handler<C>(fn: (request: Request, ctx: C) => Promise<Response>) {
  return async (request: Request, ctx: C): Promise<Response> => {
    try {
      await enforceClientRateLimit(request);
      return await fn(request, ctx);
    } catch (e) {
      unstable_rethrow(e); // let Next.js internal control-flow errors (e.g. prerender bail-out) through
      return errorResponse(e);
    }
  };
}
