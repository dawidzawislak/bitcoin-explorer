import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChainDataRepository } from "@/server/db/chain-repository";
import * as schema from "@/server/db/schema";
import { PgLabelStore } from "@/server/labels/label-store";

const url = process.env.TEST_DATABASE_URL;
const ADDR = "bc1qtestlabelstore000000000000000000000000";

describe.skipIf(!url)("PgLabelStore (PostgreSQL)", () => {
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  const store = new PgLabelStore(db);
  const repo = new ChainDataRepository(db);
  beforeAll(() => db.delete(schema.addressLabels).where(eq(schema.addressLabels.address, ADDR)));
  afterAll(async () => {
    await db.delete(schema.addressLabels).where(eq(schema.addressLabels.address, ADDR));
    await pool.end();
  });

  it("persists user labels with an entity row", async () => {
    await store.addUserLabel(ADDR, { name: "Case 42 suspect", category: "known_wallet", note: "n", verifiedBy: "inv" });
    const [l] = await store.userLabels(ADDR);
    expect(l).toMatchObject({ name: "Case 42 suspect", verifiedBy: "inv", note: "n" });
    expect(l.verifiedAt).not.toBeNull();
    const ent = await db.select().from(schema.entities).where(eq(schema.entities.id, "entity:case 42 suspect"));
    expect(ent).toHaveLength(1);
  });

  it("a provider refresh never overwrites an investigator verification", async () => {
    const provLabel = {
      name: "Bitstamp.net",
      category: "exchange" as const,
      source: "walletexplorer" as const,
      confidence: 0.6,
      verifiedAt: null,
      provenance: { provider: "walletexplorer" as const, kind: "reported" as const, fetchedAt: 1, cached: false },
    };
    await repo.upsertLabels(ADDR, [provLabel]);
    await store.setVerification(ADDR, { source: "walletexplorer", name: "Bitstamp.net", category: "exchange", confidence: 0.6, verified: true, by: "inv", note: "subpoena" });
    await repo.upsertLabels(ADDR, [{ ...provLabel, confidence: 0.7 }]);
    const [row] = await db
      .select()
      .from(schema.addressLabels)
      .where(and(eq(schema.addressLabels.address, ADDR), eq(schema.addressLabels.source, "walletexplorer")));
    expect(row.verifiedBy).toBe("inv");
    expect(row.note).toBe("subpoena");
    expect(row.confidence).toBe(0.7);
    const v = await store.verifications(ADDR);
    expect(v.find((x) => x.source === "walletexplorer")?.verifiedAt).not.toBeNull();
  });
});
