import { z } from "zod";
import { ApiError, handler, json } from "@/server/api/http";
import { parseId, projectRepo } from "@/server/projects";

type Ctx = { params: Promise<{ projectId: string }> };

/** Project with its snapshot list (without snapshot payloads). */
export const GET = handler(async (_r: Request, { params }: Ctx) => {
  const project = await projectRepo().get(parseId((await params).projectId, "project"));
  if (!project) throw new ApiError(404, "not_found", "Project not found");
  return json({ project });
});

const patch = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(2000).nullable().optional() });

export const PATCH = handler(async (request: Request, { params }: Ctx) => {
  const id = parseId((await params).projectId, "project");
  const ok = await projectRepo().update(id, patch.parse(await request.json().catch(() => ({}))));
  if (!ok) throw new ApiError(404, "not_found", "Project not found");
  return json({ project: await projectRepo().get(id) });
});

/** Deletes the project and all its snapshots. */
export const DELETE = handler(async (_r: Request, { params }: Ctx) => {
  const ok = await projectRepo().remove(parseId((await params).projectId, "project"));
  if (!ok) throw new ApiError(404, "not_found", "Project not found");
  return json({ deleted: true });
});
