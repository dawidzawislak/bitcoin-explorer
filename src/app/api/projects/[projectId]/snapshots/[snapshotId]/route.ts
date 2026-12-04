import { ApiError, handler, json } from "@/server/api/http";
import { parseId, projectRepo } from "@/server/projects";

type Ctx = { params: Promise<{ projectId: string; snapshotId: string }> };

/** Full snapshot payload (investigation file). */
export const GET = handler(async (_r: Request, { params }: Ctx) => {
  const p = await params;
  const snap = await projectRepo().getSnapshot(parseId(p.projectId, "project"), parseId(p.snapshotId, "snapshot"));
  if (!snap || !snap.state) throw new ApiError(404, "not_found", "Snapshot not found");
  return json(snap);
});

export const DELETE = handler(async (_r: Request, { params }: Ctx) => {
  const p = await params;
  const ok = await projectRepo().deleteSnapshot(parseId(p.projectId, "project"), parseId(p.snapshotId, "snapshot"));
  if (!ok) throw new ApiError(404, "not_found", "Snapshot not found");
  return json({ deleted: true });
});
