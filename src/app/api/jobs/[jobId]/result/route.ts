import { ApiError, handler, json } from "@/server/api/http";
import { getJobRunner } from "@/server/jobs";

type Ctx = { params: Promise<{ jobId: string }> };

/** Final (or partial, if cancelled/timed out) result of a finished job. */
export const GET = handler(async (_request: Request, { params }: Ctx) => {
  const job = getJobRunner().get((await params).jobId);
  if (!job) throw new ApiError(404, "not_found", "Job not found");
  if (job.finishedAt === null) throw new ApiError(409, "not_finished", `Job is ${job.status}`);
  if (job.result === undefined) throw new ApiError(410, "no_result", job.error ?? `Job ${job.status} without a result`);
  return json({ jobId: job.id, status: job.status, result: job.result });
});
