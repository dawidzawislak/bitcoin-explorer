import { describe, expect, it } from "vitest";
import { MemoryCache } from "@/server/infra/cache";
import { CircuitBreaker } from "@/server/infra/circuit-breaker";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";

describe("CircuitBreaker", () => {
  it("closed → open → half-open → closed", () => {
    let now = 0;
    const b = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 100 }, () => now);
    b.recordFailure();
    expect(b.getState()).toBe("closed");
    b.recordFailure();
    expect(b.getState()).toBe("open");
    expect(b.tryAcquire()).toBe(false);
    now = 100;
    expect(b.getState()).toBe("half_open");
    expect(b.tryAcquire()).toBe(true);
    expect(b.tryAcquire()).toBe(false); // single trial
    b.recordSuccess();
    expect(b.getState()).toBe("closed");
  });

  it("half-open failure re-opens", () => {
    let now = 0;
    const b = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 10 }, () => now);
    b.recordFailure();
    now = 10;
    expect(b.tryAcquire()).toBe(true);
    b.recordFailure();
    expect(b.getState()).toBe("open");
  });
});

describe("MemoryRateLimiter", () => {
  it("allows burst then refills at the configured rate", async () => {
    let now = 0;
    const rl = new MemoryRateLimiter(() => now);
    const rule = { ratePerSecond: 2, burst: 2 };
    expect((await rl.tryAcquire("k", rule)).allowed).toBe(true);
    expect((await rl.tryAcquire("k", rule)).allowed).toBe(true);
    const denied = await rl.tryAcquire("k", rule);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(500);
    now = 500;
    expect((await rl.tryAcquire("k", rule)).allowed).toBe(true);
  });
});

describe("MemoryCache", () => {
  it("expires entries and preserves bigint", async () => {
    let now = 0;
    const c = new MemoryCache(10, () => now);
    await c.set("a", { v: 5n }, 1);
    expect(await c.get("a")).toEqual({ v: 5n });
    now = 1000;
    expect(await c.get("a")).toBeUndefined();
  });
  it("evicts oldest when full", async () => {
    const c = new MemoryCache(2);
    await c.set("a", 1, 10);
    await c.set("b", 2, 10);
    await c.set("c", 3, 10);
    expect(await c.get("a")).toBeUndefined();
    expect(await c.get("c")).toBe(3);
  });
});
