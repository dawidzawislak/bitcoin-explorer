import { ApiError, handler, json } from "@/server/api/http";
import { getJobRunner } from "@/server/jobs";

type Ctx = { params: Promise<{ jobId: string }> };

/** Requests cancellation. A running trace stops at the next check and keeps its partial result. */
export const POST = handler(async (_request: Request, { params }: Ctx) => {
  const id = (await params).jobId;
  const runner = getJobRunner();
  if (!runner.get(id)) throw new ApiError(404, "not_found", "Job not found");
  const accepted = runner.cancel(id);
  return json({ accepted, status: runner.get(id)!.status }, { status: accepted ? 202 : 409 });
});
