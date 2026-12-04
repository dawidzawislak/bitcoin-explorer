import { ApiError, handler, json } from "@/server/api/http";
import { getJobRunner } from "@/server/jobs";

type Ctx = { params: Promise<{ jobId: string }> };

/** Job status and progress (without the result payload). */
export const GET = handler(async (_request: Request, { params }: Ctx) => {
  const job = getJobRunner().get((await params).jobId);
  if (!job) throw new ApiError(404, "not_found", "Job not found (jobs are kept in memory and expire)");
  const { result, ...rest } = job;
  return json({ ...rest, hasResult: result !== undefined });
});
