import { describe, expect, it } from "vitest";
import { entityIdForName } from "@/domain/entities";
import type { AddressLabel } from "@/domain/models";
import { MemoryLabelStore } from "@/server/labels/label-store";
import { applyLabelOverlay } from "@/server/labels/overlay";

const provLabel: AddressLabel = {
  name: "Bitstamp.net",
  category: "exchange",
  source: "walletexplorer",
  confidence: 0.6,
  verifiedAt: null,
  provenance: { provider: "walletexplorer", kind: "reported", fetchedAt: 1, cached: true },
};

describe("applyLabelOverlay", () => {
  it("applies verifications by (source, name) without mutating provider data", () => {
    const merged = applyLabelOverlay([provLabel], [], [{ source: "walletexplorer", name: "bitstamp.NET", verifiedAt: 50, verifiedBy: "inv", note: "KYC response #12" }]);
    expect(merged[0]).toMatchObject({ verifiedAt: 50, verifiedBy: "inv", note: "KYC response #12", entityId: entityIdForName("Bitstamp.net") });
    expect(provLabel.verifiedAt).toBeNull();
  });

  it("does not apply a verification to a different source with the same name", () => {
    const merged = applyLabelOverlay([provLabel], [], [{ source: "user", name: "Bitstamp.net", verifiedAt: 50, verifiedBy: "inv", note: null }]);
    expect(merged[0].verifiedAt).toBeNull();
  });

  it("ranks verified and user labels first", () => {
    const user: AddressLabel = { ...provLabel, name: "Suspect wallet", category: "known_wallet", source: "user", confidence: 0.9 };
    expect(applyLabelOverlay([provLabel], [user], []).map((l) => l.source)).toEqual(["user", "walletexplorer"]);
  });
});

describe("MemoryLabelStore", () => {
  it("adds, verifies and removes user labels", async () => {
    const s = new MemoryLabelStore();
    const l = await s.addUserLabel("a", { name: "Suspect", category: "known_wallet", note: "from case file", verifiedBy: null });
    expect(l).toMatchObject({ source: "user", verifiedAt: null, provenance: { kind: "user" } });
    await s.setVerification("a", { source: "user", name: "Suspect", category: "known_wallet", confidence: 0.9, verified: true, by: "inv", note: "confirmed" });
    expect((await s.userLabels("a"))[0]).toMatchObject({ verifiedBy: "inv", note: "confirmed" });
    expect((await s.verifications("a"))[0].verifiedAt).not.toBeNull();
    expect(await s.removeUserLabel("a", "suspect")).toBe(true);
    expect(await s.userLabels("a")).toEqual([]);
    expect(await s.verifications("a")).toEqual([]);
  });

  it("unverifying clears verifier but keeps the note", async () => {
    const s = new MemoryLabelStore();
    await s.setVerification("a", { source: "walletexplorer", name: "X", category: "exchange", confidence: 0.6, verified: false, by: "inv", note: "doubtful" });
    expect((await s.verifications("a"))[0]).toMatchObject({ verifiedAt: null, verifiedBy: null, note: "doubtful" });
  });
});
