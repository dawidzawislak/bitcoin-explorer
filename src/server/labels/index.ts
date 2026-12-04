import "server-only";
import { getDb } from "@/server/db/client";
import { type LabelStore, MemoryLabelStore, PgLabelStore } from "./label-store";

const g = globalThis as unknown as { __bfeLabelStore?: LabelStore };

/** PostgreSQL-backed when DATABASE_URL is set; otherwise an in-memory (non-persistent) store. */
export function getLabelStore(): LabelStore {
  if (!g.__bfeLabelStore) {
    const db = getDb();
    g.__bfeLabelStore = db ? new PgLabelStore(db) : new MemoryLabelStore();
  }
  return g.__bfeLabelStore;
}
