import type { ProviderId } from "@/domain/models";
import { ProviderError } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  signal: AbortSignal;
  headers?: Record<string, string>;
  /** Treat these HTTP statuses as "not_found". Default: [404]. */
  notFoundStatuses?: number[];
  /** Treat these HTTP statuses as "rate_limited" (retryable). Default: [429]. */
  rateLimitStatuses?: number[];
  fetchImpl?: FetchLike;
}

/** Removes secrets from URLs before they are logged or put into provenance. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) {
      if (/key|token|secret/i.test(key)) u.searchParams.set(key, "***");
    }
    return u.toString();
  } catch {
    return url.replace(/(apikey|api_key|key|token)=[^&]+/gi, "$1=***");
  }
}

/** Path + redacted query, suitable for provenance `resource`. */
export function resourceOf(url: string): string {
  const r = redactUrl(url);
  try {
    const u = new URL(r);
    return u.pathname + u.search;
  } catch {
    return r;
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return secs * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

async function request(provider: ProviderId, url: string, opts: HttpOptions): Promise<Response> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      signal: opts.signal,
      headers: { accept: "application/json", ...opts.headers },
      cache: "no-store",
    });
  } catch (err) {
    if (opts.signal.aborted) {
      const reason = opts.signal.reason;
      const isTimeout = reason instanceof Error && reason.name === "TimeoutError";
      throw new ProviderError(provider, isTimeout ? "timeout" : "unavailable", isTimeout ? "request timed out" : "request aborted");
    }
    throw new ProviderError(provider, "unavailable", `network error: ${(err as Error).message}`);
  }
  const notFound = opts.notFoundStatuses ?? [404];
  if (notFound.includes(res.status)) throw new ProviderError(provider, "not_found", `HTTP ${res.status} for ${resourceOf(url)}`, res.status);
  if ((opts.rateLimitStatuses ?? [429]).includes(res.status))
    throw new ProviderError(provider, "rate_limited", `HTTP ${res.status}`, res.status, parseRetryAfter(res.headers.get("retry-after")));
  if (res.status === 401 || res.status === 403) throw new ProviderError(provider, "unauthorized", `HTTP ${res.status}`, res.status);
  if (res.status >= 500) throw new ProviderError(provider, "unavailable", `HTTP ${res.status}`, res.status);
  if (!res.ok) throw new ProviderError(provider, "bad_response", `HTTP ${res.status} for ${resourceOf(url)}`, res.status);
  return res;
}

export async function fetchJson(provider: ProviderId, url: string, opts: HttpOptions): Promise<unknown> {
  const res = await request(provider, url, opts);
  try {
    return await res.json();
  } catch {
    throw new ProviderError(provider, "bad_response", "response is not valid JSON");
  }
}

export async function fetchText(provider: ProviderId, url: string, opts: HttpOptions): Promise<string> {
  const res = await request(provider, url, opts);
  return res.text();
}
