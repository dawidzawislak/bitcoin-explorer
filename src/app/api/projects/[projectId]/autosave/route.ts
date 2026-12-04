import { z } from "zod";
import { investigationFileSchema } from "@/features/export/investigation-file";
import type { InvestigationFileV1 } from "@/features/export/investigation-file";
import { ApiError, handler, json } from "@/server/api/http";
import { MAX_SNAPSHOT_BYTES, parseId, projectRepo } from "@/server/projects";

type Ctx = { params: Promise<{ projectId: string }> };

const body = z.object({ state: investigationFileSchema });

/** Overwrites the project's single autosave snapshot with the current investigation. */
export const PUT = handler(async (request: Request, { params }: Ctx) => {
  const projectId = parseId((await params).projectId, "project");
  const text = await request.text();
  if (text.length > MAX_SNAPSHOT_BYTES) throw new ApiError(413, "too_large", "Snapshot exceeds 25 MB");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "Body is not JSON");
  }
  const b = body.parse(raw);
  const snapshot = await projectRepo().upsertAutosave(projectId, b.state as unknown as InvestigationFileV1);
  if (!snapshot) throw new ApiError(404, "not_found", "Project not found");
  return json({ snapshot });
});
