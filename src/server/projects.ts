import "server-only";
import { z } from "zod";
import { ApiError } from "@/server/api/http";
import { getDb } from "@/server/db/client";
import { ProjectRepository } from "@/server/db/project-repository";

/** Projects require PostgreSQL; without DATABASE_URL the API answers 503. */
export function projectRepo(): ProjectRepository {
  const db = getDb();
  if (!db) throw new ApiError(503, "persistence_disabled", "Projects need PostgreSQL — set DATABASE_URL and run `pnpm db:migrate`");
  return new ProjectRepository(db);
}

export const uuid = z.uuid();

export function parseId(raw: string, what: string): string {
  const r = uuid.safeParse(raw);
  if (!r.success) throw new ApiError(400, "invalid_id", `Invalid ${what} id`);
  return r.data;
}

/** Snapshot payloads can be large (full transactions); cap to protect the server. */
export const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;
