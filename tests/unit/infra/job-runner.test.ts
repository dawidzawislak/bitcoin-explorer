import { describe, expect, it } from "vitest";
import { InProcessJobRunner } from "@/server/jobs/job-runner";

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe("InProcessJobRunner", () => {
  it("runs jobs, reports progress and stores the result", async () => {
    const r = new InProcessJobRunner({ maxConcurrent: 1, maxRetained: 10 });
    const job = r.submit("trace", { a: 1 }, async (ctx) => {
      ctx.report({ currentDepth: 1, processedAddresses: 2, discoveredAddresses: 3, processedTransactions: 4, queueSize: 0, currentAddress: null, elapsedMs: 1 });
      return { result: 42 };
    });
    await tick();
    expect(r.get(job.id)).toMatchObject({ status: "completed", result: 42, progress: { processedAddresses: 2 } });
  });

  it("queues beyond max concurrency and cancels queued jobs immediately", async () => {
    const r = new InProcessJobRunner({ maxConcurrent: 1, maxRetained: 10 });
    const a = r.submit<object, string>("trace", {}, (ctx) => new Promise((res) => ctx.signal.addEventListener("abort", () => res({ result: "partial", cancelled: true }))));
    const b = r.submit("trace", {}, async () => ({ result: "b" }));
    expect(r.get(b.id)?.status).toBe("queued");
    expect(r.cancel(b.id)).toBe(true);
    expect(r.get(b.id)?.status).toBe("cancelled");
    expect(r.cancel(a.id)).toBe(true);
    await tick();
    expect(r.get(a.id)).toMatchObject({ status: "cancelled", result: "partial" });
    expect(r.cancel(a.id)).toBe(false);
  });

  it("marks thrown errors as failed and notifies subscribers", async () => {
    const r = new InProcessJobRunner({ maxConcurrent: 1, maxRetained: 10 });
    const seen: string[] = [];
    const job = r.submit("trace", {}, async () => {
      await tick();
      throw new Error("boom");
    });
    r.subscribe(job.id, (j) => seen.push(j.status));
    await tick(20);
    expect(r.get(job.id)).toMatchObject({ status: "failed", error: "boom" });
    expect(seen).toContain("failed");
  });
});
