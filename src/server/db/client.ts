import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

const g = globalThis as unknown as { __bfeDb?: Database | null };

/** Shared Drizzle client, or `null` when DATABASE_URL is not configured (persistence disabled). */
export function getDb(): Database | null {
  if (g.__bfeDb !== undefined) return g.__bfeDb;
  const url = process.env.DATABASE_URL;
  g.__bfeDb = url ? drizzle(new Pool({ connectionString: url, max: 10 }), { schema }) : null;
  return g.__bfeDb;
}
