import { beforeEach, describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { addressesCsv, csvCell, toCsv, tracePathsCsv, transactionIoCsv, transactionsCsv } from "@/features/export/csv";
import { InvestigationFileError, parseInvestigationFile, toInvestigationFile } from "@/features/export/investigation-file";
import { useInvestigation } from "@/features/investigation/store";
import type { WireTraceResult, WireTransaction } from "@/lib/api-client";
import { MemoryCache } from "@/server/infra/cache";
import { MemoryRateLimiter } from "@/server/infra/rate-limiter";
import { ProviderManager } from "@/server/providers/manager";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions, MockProvider } from "@/server/providers/mock/mock-provider";
import { ProviderRegistry } from "@/server/providers/registry";
import { runTrace } from "@/server/tracing/engine";

const txs = buildFixtureTransactions(1).map((t) => toWire(t) as WireTransaction);
const tx = (seed: string) => txs.find((t) => t.txid === deriveTxid(seed))!;

async function traceResult(): Promise<WireTraceResult> {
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
  const r = await runTrace(
    { startAddresses: [A.VICTIM_1], targetAddresses: [], maxDepth: 4, direction: "outgoing", filters: { includeMempool: true }, maxAddresses: 100, maxTransactions: 100, maxTransactionsPerAddress: 25, maxExecutionTimeMs: 5000, stopAtTargets: true, stopAtCategories: ["mixer", "exchange"], strategy: "all" },
    { getAddressTransactions: m.getAddressTransactions.bind(m), getLabels: async (a, s) => (await m.getAddressLabels(a, s)).labels },
  );
  return toWire(r) as WireTraceResult;
}

describe("investigation file", () => {
  beforeEach(() => useInvestigation.getState().reset());

  it("round-trips the investigation through JSON export/import", async () => {
    const s = useInvestigation.getState();
    s.addAddressToGraph(A.VICTIM_1);
    s.addTransactions([tx("theft"), tx("to-mixer")], A.VICTIM_1);
    s.upsertTrace("job-1", { summary: "1 source", direction: "outgoing", result: await traceResult() });
    s.setViewMode("address");
    const before = useInvestigation.getState();
    const file = toInvestigationFile(before, new Date("2026-12-04T00:00:00Z"));
    expect(file.notes.join(" ")).toMatch(/heuristic/);
    const text = JSON.stringify(file);

    useInvestigation.getState().reset();
    useInvestigation.getState().loadInvestigation(parseInvestigationFile(text));
    const after = useInvestigation.getState();
    expect(after.graphAddresses).toEqual(before.graphAddresses);
    expect(after.transactions).toEqual(before.transactions);
    expect(after.positions).toEqual(before.positions);
    expect(after.viewMode).toBe("address");
    expect(after.traces[0].result?.paths).toEqual(before.traces[0].result?.paths);
    expect(after.traceRoles[A.MIXER_1]).toBe("terminal");
    expect(after.autoLayout).toBe(false); // restored layout is kept
  });

  it("rejects malformed or tampered files with a readable error", () => {
    const good = JSON.parse(JSON.stringify(toInvestigationFile({ ...useInvestigation.getState(), graphAddresses: [A.VICTIM_1], transactions: { [tx("theft").txid]: tx("theft") } })));
    expect(() => parseInvestigationFile("nope")).toThrow(InvestigationFileError);
    expect(() => parseInvestigationFile(JSON.stringify({ ...good, format: "other" }))).toThrow(/format/);
    const badSats = structuredClone(good);
    badSats.transactions[tx("theft").txid].outputs[0].valueSats = "1.5";
    expect(() => parseInvestigationFile(JSON.stringify(badSats))).toThrow(/satoshi/);
    const badAddr = structuredClone(good);
    badAddr.graph.addresses = ["not-an-address"];
    expect(() => parseInvestigationFile(JSON.stringify(badAddr))).toThrow(/Bitcoin address/);
    const mismatch = structuredClone(good);
    mismatch.transactions["0".repeat(64)] = mismatch.transactions[tx("theft").txid];
    expect(() => parseInvestigationFile(JSON.stringify(mismatch))).toThrow(/does not match/);
  });
});

describe("CSV", () => {
  it("quotes per RFC 4180 and neutralises formulas", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-12")).toBe("-12"); // numbers untouched
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
  });

  it("exports addresses, transactions, inputs/outputs and trace paths", async () => {
    useInvestigation.getState().reset();
    const s = useInvestigation.getState();
    s.addAddressToGraph(A.VICTIM_1);
    s.addTransactions([tx("theft")], A.VICTIM_1);
    s.upsertTrace("job-1", { summary: "x", direction: "outgoing", result: await traceResult() });
    const f = toInvestigationFile(useInvestigation.getState());

    const addr = addressesCsv(f).trim().split("\r\n");
    expect(addr[0]).toMatch(/^address,balance_sats,/);
    expect(addr).toHaveLength(1 + f.graph.addresses.length);

    const txCsv = transactionsCsv(f).trim().split("\r\n");
    expect(txCsv[1]).toContain(`${tx("theft").txid},confirmed,`);
    expect(txCsv[1]).toContain(",10000,2,2,"); // fee, inputs, outputs

    const io = transactionIoCsv(f).trim().split("\r\n");
    expect(io).toContain(`${tx("theft").txid},output,0,${A.SUSPECT_1},180000000,1.80000000,,,${deriveTxid("to-mixer")}`);

    const paths = tracePathsCsv(f).trim().split("\r\n");
    const mixerRows = paths.filter((r) => r.includes(",MurkMixer,"));
    expect(mixerRows).toHaveLength(3); // V1 → S1 → MIXER_1
    expect(mixerRows[0]).toMatch(/proportional \(haircut\) \(heuristic estimate\)$/);
    expect(mixerRows[0]).toContain(",180000000,"); // paid from V1 to S1
  });
});
