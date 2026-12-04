import { describe, expect, it } from "vitest";
import { clusterColor, NEUTRAL_CLUSTER_COLOR } from "@/domain/cluster-colors";
import { decodeTagged, encodeTagged, toWire } from "@/domain/serialization";

describe("clusterColor", () => {
  it("is deterministic and neutral for unknown clusters", () => {
    expect(clusterColor("walletexplorer:00000e7158503ed8")).toBe(clusterColor("walletexplorer:00000e7158503ed8"));
    expect(clusterColor(null)).toBe(NEUTRAL_CLUSTER_COLOR);
    expect(clusterColor(undefined)).toBe(NEUTRAL_CLUSTER_COLOR);
  });
  it("spreads different clusters across colours", () => {
    const colors = new Set(Array.from({ length: 50 }, (_, i) => clusterColor(`walletexplorer:${i.toString(16).padStart(16, "0")}`)));
    expect(colors.size).toBeGreaterThan(40);
  });
});

describe("serialization", () => {
  it("round-trips bigint losslessly with tagged encoding", () => {
    const v = { a: 2_100_000_000_000_000n, b: [1n, { c: -5n }], d: "x" };
    expect(decodeTagged(encodeTagged(v))).toEqual(v);
  });
  it("wire format encodes bigint as strings", () => {
    expect(toWire({ v: 123n, n: null })).toEqual({ v: "123", n: null });
  });
});
