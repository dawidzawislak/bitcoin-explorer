import { describe, expect, it } from "vitest";
import { estimateProportionalFlow } from "@/domain/tracing";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { ProviderManager } from "@/server/providers/manager";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions, MockProvider } from "@/server/providers/mock/mock-provider";
import { ProviderRegistry } from "@/server/providers/registry";
import { runTrace, type TraceDeps, type TraceParams } from "@/server/tracing/engine";

function deps(over: Partial<TraceDeps> = {}): TraceDeps {
  const registry = new ProviderRegistry().register({ provider: new MockProvider(), enabled: true, rateLimit: { ratePerSecond: 1000, burst: 1000 } });
  const all = ["mock" as const];
  const m = new ProviderManager(registry, new MemoryCache(), new MemoryRateLimiter(), {
    priorities: { addressInfo: all, addressTransactions: all, transaction: all, walletCluster: all, clusterAddresses: all, addressLabels: all },
    timeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    rateLimitMaxWaitMs: 10,
    circuit: { failureThreshold: 3, resetTimeoutMs: 1000 },
  });
  return {
    getAddressTransactions: m.getAddressTransactions.bind(m),
    getLabels: async (a, s) => (await m.getAddressLabels(a, s)).labels,
    ...over,
  };
}

const params = (over: Partial<TraceParams> = {}): TraceParams => ({
  startAddresses: [A.VICTIM_1],
  targetAddresses: [],
  maxDepth: 5,
  direction: "outgoing",
  filters: { includeMempool: true },
  maxAddresses: 100,
  maxTransactions: 100,
  maxTransactionsPerAddress: 25,
  maxExecutionTimeMs: 10_000,
  stopAtTargets: true,
  stopAtCategories: ["exchange", "mixer"],
  strategy: "all",
  ...over,
});

const byAddr = (r: Awaited<ReturnType<typeof runTrace>>) => new Map(r.addresses.map((a) => [a.address, a]));

describe("runTrace — stop at exchanges and mixers", () => {
  it("stops branches at exchange/mixer entities and reports them as terminals with paths", async () => {
    const r = await runTrace(params(), deps());
    const n = byAddr(r);
    expect(r.terminals.map((t) => [t.address, t.category, t.depth]).sort()).toEqual(
      [
        [A.EXCHANGE_DEPOSIT, "exchange", 2],
        [A.EXCHANGE_HOT_1, "exchange", 3],
        [A.MIXER_1, "mixer", 2],
      ].sort(),
    );
    expect(n.get(A.MIXER_1)).toMatchObject({ role: "terminal", expanded: false });
    // Nothing behind the mixer was reached.
    expect(n.has(A.SUSPECT_4)).toBe(false);
    expect(n.has(A.MERCHANT)).toBe(false);
    expect(r.transactions.map((t) => t.txid)).not.toContain(deriveTxid("mixer-out"));
    const mixerPath = r.paths.find((p) => p.end === A.MIXER_1)!;
    expect(mixerPath).toMatchObject({ kind: "terminal", source: A.VICTIM_1, hops: 2, terminal: { category: "mixer", label: "MurkMixer" } });
    expect(mixerPath.steps.map((s) => s.address)).toEqual([A.VICTIM_1, A.SUSPECT_1, A.MIXER_1]);
    expect(r.stopReason).toBe("completed");
  });

  it("goes through mixers when the stop list is empty", async () => {
    const r = await runTrace(params({ stopAtCategories: [] }), deps());
    const n = byAddr(r);
    expect(n.get(A.MIXER_1)?.expanded).toBe(true);
    expect(n.get(A.SUSPECT_4)?.depth).toBe(3);
    expect(n.has(A.MERCHANT)).toBe(true);
    expect(r.terminals).toEqual([]);
  });

  it("never stops at a labelled source address", async () => {
    const r = await runTrace(params({ startAddresses: [A.MIXER_1] }), deps());
    expect(byAddr(r).get(A.MIXER_1)).toMatchObject({ role: "source", expanded: true });
  });
});

describe("runTrace — targets and paths", () => {
  it("incoming trace finds an optional target and returns a fund-flow ordered path with a proportional estimate", async () => {
    const r = await runTrace(
      params({ startAddresses: [A.SUSPECT_4], targetAddresses: [A.VICTIM_1], direction: "incoming", stopAtCategories: [] }),
      deps(),
    );
    expect(r.targetsFound).toEqual([A.VICTIM_1]);
    expect(r.stopReason).toBe("targets_found");
    const p = r.paths.find((x) => x.kind === "target")!;
    expect(p.steps.map((s) => s.address)).toEqual([A.VICTIM_1, A.SUSPECT_1, A.MIXER_1, A.SUSPECT_4]);
    expect(p.steps.map((s) => s.txid)).toEqual([deriveTxid("theft"), deriveTxid("to-mixer"), deriveTxid("mixer-out"), undefined]);
    // 1.8×2.0/2.5 = 1.44 → 1.0×1.44/1.8 = 0.8 → 0.9×0.8/1.4 = 0.51428571
    expect(p.estimate?.perHopSats).toEqual([144_000_000n, 80_000_000n, 51_428_571n]);
    expect(p.estimate?.method).toBe("proportional (haircut)");
  });

  it("supports multiple sources and reports targets not found", async () => {
    const r = await runTrace(params({ startAddresses: [A.VICTIM_1, A.SUSPECT_3], targetAddresses: [A.SUSPECT_2, A.MERCHANT], stopAtTargets: false }), deps());
    expect(r.targetsFound).toEqual([A.SUSPECT_2]);
    expect(r.targetsNotFound).toEqual([A.MERCHANT]);
    expect(byAddr(r).get(A.SUSPECT_3)?.role).toBe("source");
  });

  it("stop-at-targets does not expand the target", async () => {
    const r = await runTrace(params({ targetAddresses: [A.SUSPECT_1, A.SUSPECT_2], stopAtCategories: [] }), deps());
    expect(r.stopReason).toBe("targets_found");
    expect(byAddr(r).get(A.SUSPECT_1)?.expanded).toBe(false);
    expect(byAddr(r).has(A.MIXER_1)).toBe(false);
  });
});

describe("runTrace — limits, strategy, cancellation", () => {
  it("respects maxDepth", async () => {
    const r = await runTrace(params({ maxDepth: 1, stopAtCategories: [] }), deps());
    expect(Math.max(...r.addresses.map((a) => a.depth))).toBe(1);
    expect(r.addresses.filter((a) => a.expanded).map((a) => a.address)).toEqual([A.VICTIM_1]);
    expect(r.stopReason).toBe("max_depth");
  });

  it("respects maxAddresses and maxTransactions", async () => {
    const a = await runTrace(params({ maxAddresses: 3, stopAtCategories: [] }), deps());
    expect(a.addresses).toHaveLength(3);
    expect(a.stopReason).toBe("max_addresses");
    const t = await runTrace(params({ maxTransactions: 2, stopAtCategories: [] }), deps());
    expect(t.transactions).toHaveLength(2);
  });

  it("largest-counterparty strategy follows only the biggest output", async () => {
    const r = await runTrace(params({ strategy: "largest", stopAtCategories: [], maxDepth: 2 }), deps());
    const d1 = r.addresses.filter((a) => a.depth === 1).map((a) => a.address);
    expect(d1).toEqual([A.SUSPECT_1]); // 1.8 BTC beats 0.6999 to S2
  });

  it("direction both discovers upstream and downstream", async () => {
    const r = await runTrace(params({ startAddresses: [A.SUSPECT_1], direction: "both", maxDepth: 1, stopAtCategories: [] }), deps());
    const d1 = new Set(r.addresses.filter((a) => a.depth === 1).map((a) => a.address));
    expect(d1).toEqual(new Set([A.VICTIM_1, A.VICTIM_2, A.MIXER_1, A.SUSPECT_3, A.SUSPECT_4]));
  });

  it("cancellation returns a partial result", async () => {
    const ac = new AbortController();
    const r = await runTrace(params({ stopAtCategories: [] }), deps(), {
      signal: ac.signal,
      onProgress: (p) => {
        if (p.processedAddresses >= 1) ac.abort();
      },
    });
    expect(r.stopReason).toBe("cancelled");
    expect(r.addresses.length).toBeGreaterThan(0);
  });

  it("times out gracefully", async () => {
    const slow: TraceDeps = deps();
    const r = await runTrace(params({ maxExecutionTimeMs: 50, stopAtCategories: [] }), {
      ...slow,
      getAddressTransactions: (a, o, s) => new Promise((res, rej) => {
        const t = setTimeout(() => slow.getAddressTransactions(a, o, s).then(res, rej), 200);
        s?.addEventListener("abort", () => (clearTimeout(t), rej(s.reason)));
      }),
    });
    expect(r.stopReason).toBe("timeout");
  });

  it("records provider errors and continues; failed label lookups do not stop the branch", async () => {
    const base = deps();
    const r = await runTrace(params(), {
      ...base,
      getLabels: async (a, s) => {
        if (a === A.MIXER_1) throw new Error("rate limited");
        return base.getLabels(a, s);
      },
      getAddressTransactions: async (a, o, s) => {
        if (a === A.SUSPECT_2) throw new Error("provider down");
        return base.getAddressTransactions(a, o, s);
      },
    });
    expect(r.errors).toEqual([{ address: A.SUSPECT_2, message: "provider down" }]);
    expect(byAddr(r).get(A.MIXER_1)).toMatchObject({ labelLookup: "failed", expanded: true });
    expect(r.stats.labelLookupsFailed).toBe(1);
  });
});

describe("estimateProportionalFlow", () => {
  it("returns null when input values are unknown", () => {
    const txs = buildFixtureTransactions(1);
    const theft = txs.find((t) => t.txid === deriveTxid("theft"))!;
    const broken = { ...theft, inputs: theft.inputs.map((i) => ({ ...i, valueSats: null })) };
    const path = { source: A.VICTIM_1, end: A.SUSPECT_1, kind: "target" as const, hops: 1, steps: [{ address: A.VICTIM_1, txid: theft.txid }, { address: A.SUSPECT_1 }] };
    expect(estimateProportionalFlow(path, new Map([[theft.txid, theft]]))?.finalSats).toBe(144_000_000n);
    expect(estimateProportionalFlow(path, new Map([[theft.txid, broken]]))).toBeNull();
  });
});

describe("runTrace — stop at targets disabled", () => {
  it("reports targets but keeps tracing through and past them", async () => {
    const r = await runTrace(params({ targetAddresses: [A.SUSPECT_1], stopAtTargets: false, stopAtCategories: [] }), deps());
    const n = byAddr(r);
    expect(r.targetsFound).toEqual([A.SUSPECT_1]);
    expect(n.get(A.SUSPECT_1)).toMatchObject({ role: "target", expanded: true });
    expect(n.has(A.MIXER_1)).toBe(true); // reached only through the target
    expect(r.stopReason).not.toBe("targets_found");
    expect(r.paths.find((p) => p.kind === "target")?.end).toBe(A.SUSPECT_1);
  });
});

describe("runTrace — amount filters apply per counterparty", () => {
  const addrs = (r: Awaited<ReturnType<typeof runTrace>>) => r.addresses.map((a) => a.address).sort();

  it("min amount: only follows counterparties that received at least the minimum", async () => {
    // V1 → theft: S1 1.8 ✓, S2 0.6999 ✗ ; S1 → to-mixer: M1 1.0 ✓, S3 0.7999 ✗ ; M1 → mixer-out: S4 0.9 ✗, MERCHANT 0.4999 ✗
    const r = await runTrace(params({ stopAtCategories: [], filters: { includeMempool: true, minAmountSats: 100_000_000n } }), deps());
    expect(addrs(r)).toEqual([A.VICTIM_1, A.SUSPECT_1, A.MIXER_1].sort());
    expect(r.transactions.map((t) => t.txid).sort()).toEqual([deriveTxid("theft"), deriveTxid("to-mixer")].sort());
  });

  it("max amount: follows small edges even inside large transactions", async () => {
    // theft total is 2.4999 BTC (> max) but its 0.6999 output to S2 is within range.
    const r = await runTrace(params({ stopAtCategories: [], filters: { includeMempool: true, maxAmountSats: 80_000_000n } }), deps());
    expect(addrs(r)).toContain(A.SUSPECT_2);
    expect(addrs(r)).toContain(A.EXCHANGE_DEPOSIT); // 0.6998
    expect(addrs(r)).not.toContain(A.SUSPECT_1); // 1.8
  });

  it("incoming: uses the counterparty's input value", async () => {
    // S1 ← theft inputs: V1 2.0 ✓, V2 0.5 ✗
    const r = await runTrace(
      params({ startAddresses: [A.SUSPECT_1], direction: "incoming", maxDepth: 1, stopAtCategories: [], filters: { includeMempool: false, minAmountSats: 100_000_000n } }),
      deps(),
    );
    expect(addrs(r)).toEqual([A.SUSPECT_1, A.VICTIM_1].sort());
  });
});

describe("runTrace — batch label prefetch", () => {
  it("prefetches each BFS level once (excluding sources) before classifying", async () => {
    const levels: string[][] = [];
    const r = await runTrace(params(), { ...deps(), prefetchLabels: async (addrs) => void levels.push([...addrs].sort()) });
    expect(levels[0]).toEqual([A.SUSPECT_1, A.SUSPECT_2].sort()); // depth 1 (source not prefetched)
    expect(levels.length).toBe(r.stats.depthReached); // one batch per non-source level
  });
});
