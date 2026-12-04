import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { ChainDataRepository } from "@/server/db/chain-repository";
import * as schema from "@/server/db/schema";
import { deriveTxid } from "@/server/providers/mock/fixtures";
import { buildFixtureTransactions } from "@/server/providers/mock/mock-provider";

/**
 * Runs against a real PostgreSQL when TEST_DATABASE_URL is set (migrations applied), e.g.
 *   TEST_DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe pnpm test
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ChainDataRepository (PostgreSQL)", () => {
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  const repo = new ChainDataRepository(db);
  afterAll(() => pool.end());

  it("round-trips satoshi bigints and input/output structure", async () => {
    const tx = buildFixtureTransactions().find((t) => t.txid === deriveTxid("theft"))!;
    await repo.upsertTransactions([tx]);
    const outs = await db.select().from(schema.txOutputs).where(eq(schema.txOutputs.txid, tx.txid));
    expect(outs.map((o) => o.valueSats).sort()).toEqual(tx.outputs.map((o) => o.valueSats).sort());
    const ins = await db.select().from(schema.txInputs).where(eq(schema.txInputs.txid, tx.txid));
    expect(ins).toHaveLength(2);
    expect(typeof ins[0].valueSats).toBe("bigint");
  });

  it("re-upserting reflects a reorg (status/height change) without duplicating rows", async () => {
    const tx = buildFixtureTransactions().find((t) => t.txid === deriveTxid("theft"))!;
    await repo.upsertTransactions([{ ...tx, status: "mempool", blockHeight: null, blockHash: null, confirmations: 0 }]);
    const [row] = await db.select().from(schema.transactions).where(eq(schema.transactions.txid, tx.txid));
    expect(row.status).toBe("mempool");
    expect(row.blockHeight).toBeNull();
    const outs = await db.select().from(schema.txOutputs).where(eq(schema.txOutputs.txid, tx.txid));
    expect(outs).toHaveLength(tx.outputs.length);
    await repo.upsertTransactions([tx]);
  });
});
