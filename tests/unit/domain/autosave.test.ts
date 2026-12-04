import { beforeEach, describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { readSession, SESSION_KEY, writeSession } from "@/features/investigation/autosave";
import { useInvestigation } from "@/features/investigation/store";
import type { WireTransaction } from "@/lib/api-client";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

class FakeStorage implements Storage {
  data = new Map<string, string>();
  constructor(private readonly quota = Infinity) {}
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    if (v.length > this.quota) throw new DOMException("quota", "QuotaExceededError");
    this.data.set(k, v);
  }
}

const theft = toWire(buildFixtureTransactions(1).find((t) => t.txid === deriveTxid("theft"))!) as WireTransaction;

describe("session persistence", () => {
  beforeEach(() => {
    useInvestigation.getState().reset();
    useInvestigation.getState().setCurrentProject({ id: "p1", name: "Case 42" }, null);
    useInvestigation.getState().addAddressToGraph(A.VICTIM_1);
    useInvestigation.getState().addTransactions([theft], A.VICTIM_1);
  });

  it("writes and reads back the draft and current project", () => {
    const storage = new FakeStorage();
    expect(writeSession(useInvestigation.getState(), storage)).toEqual({ draftStored: true });
    const s = readSession(storage)!;
    expect(s.project).toEqual({ id: "p1", name: "Case 42" });
    expect(s.draft!.graph.addresses).toEqual(useInvestigation.getState().graphAddresses);
    expect(s.draft!.transactions[theft.txid]).toEqual(theft);
  });

  it("keeps the project but drops the draft when it exceeds the storage quota", () => {
    const storage = new FakeStorage(1_000);
    expect(writeSession(useInvestigation.getState(), storage)).toEqual({ draftStored: false });
    const s = readSession(storage)!;
    expect(s.project?.id).toBe("p1");
    expect(s.draft).toBeNull();
  });

  it("ignores corrupted or tampered drafts", () => {
    const storage = new FakeStorage();
    writeSession(useInvestigation.getState(), storage);
    const raw = JSON.parse(storage.getItem(SESSION_KEY)!);
    raw.draft.transactions[theft.txid].outputs[0].valueSats = "not-a-number";
    storage.setItem(SESSION_KEY, JSON.stringify(raw));
    expect(readSession(storage)!.draft).toBeNull();
    storage.setItem(SESSION_KEY, "{broken");
    expect(readSession(storage)).toBeNull();
  });
});
