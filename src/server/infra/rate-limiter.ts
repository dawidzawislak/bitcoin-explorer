import type { Redis } from "ioredis";

export interface RateLimitRule {
  /** Sustained requests per second. */
  ratePerSecond: number;
  /** Bucket capacity (max burst). */
  burst: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** When not allowed: how long until a token becomes available (ms). */
  retryAfterMs: number;
}

/** Token-bucket limiter. `tryAcquire` never blocks. */
export interface RateLimiter {
  tryAcquire(key: string, rule: RateLimitRule): Promise<RateLimitDecision>;
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  async tryAcquire(key: string, rule: RateLimitRule): Promise<RateLimitDecision> {
    const now = this.now();
    const b = this.buckets.get(key) ?? { tokens: rule.burst, updatedAt: now };
    const elapsed = Math.max(0, now - b.updatedAt) / 1000;
    b.tokens = Math.min(rule.burst, b.tokens + elapsed * rule.ratePerSecond);
    b.updatedAt = now;
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, retryAfterMs: 0 };
    }
    return { allowed: false, retryAfterMs: Math.ceil(((1 - b.tokens) / rule.ratePerSecond) * 1000) };
  }
}

/** Atomic token bucket in Redis (shared across app instances and workers). */
const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then tokens = burst; ts = now end
local elapsed = math.max(0, now - ts) / 1000
tokens = math.min(burst, tokens + elapsed * rate)
local allowed = 0
local retry = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil(((1 - tokens) / rate) * 1000)
end
redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', key, math.ceil((burst / rate) * 1000) + 1000)
return {allowed, retry}
`;

export class RedisRateLimiter implements RateLimiter {
  private readonly memoryFallback = new MemoryRateLimiter();

  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bfe:rl:",
  ) {}

  async tryAcquire(key: string, rule: RateLimitRule): Promise<RateLimitDecision> {
    try {
      const [allowed, retry] = (await this.redis.eval(
        TOKEN_BUCKET_LUA,
        1,
        this.prefix + key,
        rule.ratePerSecond,
        rule.burst,
        Date.now(),
      )) as [number, number];
      return { allowed: allowed === 1, retryAfterMs: retry };
    } catch {
      return this.memoryFallback.tryAcquire(key, rule);
    }
  }
}

/** Waits for a token up to `maxWaitMs`; returns false if it would have to wait longer. */
export async function acquireWithWait(
  limiter: RateLimiter,
  key: string,
  rule: RateLimitRule,
  maxWaitMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const d = await limiter.tryAcquire(key, rule);
    if (d.allowed) return true;
    if (Date.now() + d.retryAfterMs > deadline) return false;
    await sleep(d.retryAfterMs, signal);
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
