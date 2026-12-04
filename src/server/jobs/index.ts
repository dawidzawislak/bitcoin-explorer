import "server-only";
import { InProcessJobRunner, type JobRunner } from "./job-runner";

const g = globalThis as unknown as { __bfeJobRunner?: JobRunner };

export function getJobRunner(): JobRunner {
  return (g.__bfeJobRunner ??= new InProcessJobRunner({ maxConcurrent: 2, maxRetained: 100 }));
}
