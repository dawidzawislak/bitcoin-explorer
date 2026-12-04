import { describe, expect, it } from "vitest";
import { exploreRequestSchema } from "@/server/api/schemas";
import { buildExploreBody, FilterFormError, summarizeFilters } from "@/features/investigation/explore-request";
import { DEFAULT_EXPLORE_FILTERS } from "@/features/investigation/store";

const NOW = 1_800_000_000;
const f = (over = {}) => ({ ...DEFAULT_EXPLORE_FILTERS, ...over });

describe("buildExploreBody", () => {
  it("defaults to all history and is accepted by the API schema", () => {
    const body = buildExploreBody("addr", "both", f(), NOW);
    expect(body.dateFrom).toBeUndefined();
    expect(exploreRequestSchema.safeParse(body).success).toBe(true);
  });

  it("resolves presets relative to now", () => {
    const body = buildExploreBody("addr", "incoming", f({ timeRange: "7d" }), NOW);
    expect(Date.parse(body.dateFrom!) / 1000).toBe(NOW - 7 * 86_400);
    expect(body.dateTo).toBeUndefined();
  });

  it("custom range covers whole UTC days", () => {
    const body = buildExploreBody("addr", "both", f({ timeRange: "custom", customFrom: "2026-01-01", customTo: "2026-01-31" }), NOW);
    expect(body.dateFrom).toBe("2026-01-01T00:00:00.000Z");
    expect(body.dateTo).toBe("2026-01-31T23:59:59.000Z");
  });

  it("converts BTC to integer sats strings exactly", () => {
    const body = buildExploreBody("addr", "both", f({ minAmountBtc: "0.1", maxAmountBtc: "1.23456789" }), NOW);
    expect(body).toMatchObject({ minAmountSats: "10000000", maxAmountSats: "123456789" });
  });

  it.each([
    [{ minAmountBtc: "0.000000001" }, /8 decimals/],
    [{ minAmountBtc: "2", maxAmountBtc: "1" }, /exceeds/],
    [{ minConfirmations: "1.5" }, /whole number/],
    [{ timeRange: "custom", customFrom: "2026-02-01", customTo: "2026-01-01" }, /before/],
  ])("rejects invalid input %o", (over, msg) => {
    expect(() => buildExploreBody("addr", "both", f(over), NOW)).toThrow(FilterFormError);
    expect(() => buildExploreBody("addr", "both", f(over), NOW)).toThrow(msg);
  });

  it("summarises filters", () => {
    expect(summarizeFilters(f({ timeRange: "30d", minAmountBtc: "0.5", includeMempool: false }))).toBe("Last 30 days · 0.5–∞ BTC · no mempool · max 25 tx");
  });
});
