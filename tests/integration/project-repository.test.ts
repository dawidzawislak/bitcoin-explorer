import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { toWire } from "@/domain/serialization";
import { parseInvestigationFile, toInvestigationFile } from "@/features/export/investigation-file";
import { useInvestigation } from "@/features/investigation/store";
import type { WireTransaction } from "@/lib/api-client";
import { ProjectRepository } from "@/server/db/project-repository";
import * as schema from "@/server/db/schema";
import { A, deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ProjectRepository (PostgreSQL)", () => {
  const pool = new Pool({ connectionString: url });
  const repo = new ProjectRepository(drizzle(pool, { schema }));
  const created: string[] = [];
  afterAll(async () => {
    for (const id of created) await repo.remove(id);
    await pool.end();
  });

  it("creates projects, stores self-contained snapshots and restores them exactly", async () => {
    const p = await repo.create("Case 42", "theft investigation");
    created.push(p.id);
    const theft = toWire(buildFixtureTransactions(1).find((t) => t.txid === deriveTxid("theft"))!) as WireTransaction;
    useInvestigation.getState().reset();
    useInvestigation.getState().addAddressToGraph(A.VICTIM_1);
    useInvestigation.getState().addTransactions([theft], A.VICTIM_1);
    const file = toInvestigationFile(useInvestigation.getState());

    const snap = await repo.createSnapshot(p.id, "after first exploration", file);
    expect(snap).toMatchObject({ name: "after first exploration", addressCount: file.graph.addresses.length, transactionCount: 1 });

    const listed = (await repo.list()).find((x) => x.id === p.id)!;
    expect(listed.snapshotCount).toBe(1);
    const detail = await repo.get(p.id);
    expect(detail!.snapshots[0].id).toBe(snap!.id);

    const loaded = await repo.getSnapshot(p.id, snap!.id);
    // JSONB round-trip keeps the file valid and identical.
    const restored = parseInvestigationFile(JSON.stringify(loaded!.state));
    expect(restored.transactions[theft.txid]).toEqual(file.transactions[theft.txid]);
    expect(restored.graph.positions).toEqual(file.graph.positions);
  });

  it("scopes snapshots to their project and cascades deletes", async () => {
    const a = await repo.create("A", null);
    const b = await repo.create("B", null);
    created.push(b.id);
    useInvestigation.getState().reset();
    useInvestigation.getState().addAddressToGraph(A.SUSPECT_1);
    const snap = await repo.createSnapshot(a.id, "s", toInvestigationFile(useInvestigation.getState()));
    expect(await repo.getSnapshot(b.id, snap!.id)).toBeNull(); // wrong project
    expect(await repo.createSnapshot("00000000-0000-4000-8000-000000000000", "x", toInvestigationFile(useInvestigation.getState()))).toBeNull();
    expect(await repo.remove(a.id)).toBe(true);
    expect(await repo.getSnapshot(a.id, snap!.id)).toBeNull();
  });
});

describe.skipIf(!url)("ProjectRepository autosave (PostgreSQL)", () => {
  const pool = new Pool({ connectionString: url });
  const repo = new ProjectRepository(drizzle(pool, { schema }));
  afterAll(() => pool.end());

  it("keeps exactly one autosave per project, overwritten in place", async () => {
    const p = await repo.create("Autosave test", null);
    try {
      useInvestigation.getState().reset();
      useInvestigation.getState().addAddressToGraph(A.VICTIM_1);
      const first = await repo.upsertAutosave(p.id, toInvestigationFile(useInvestigation.getState()));
      useInvestigation.getState().addAddressToGraph(A.SUSPECT_1);
      const second = await repo.upsertAutosave(p.id, toInvestigationFile(useInvestigation.getState()));
      expect(second!.id).toBe(first!.id);
      await repo.createSnapshot(p.id, "manual", toInvestigationFile(useInvestigation.getState()));
      const detail = await repo.get(p.id);
      expect(detail!.snapshots.map((s) => [s.name, s.isAutosave])).toEqual([
        ["Autosave", true],
        ["manual", false],
      ]);
      expect(detail!.snapshots[0].addressCount).toBe(2);
    } finally {
      await repo.remove(p.id);
    }
  });
});
