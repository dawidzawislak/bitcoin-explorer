import { randomUUID } from "node:crypto";
import type { ExplorationJobKind, ExplorationJobStatus } from "@/domain/models";

export interface JobProgress {
  currentDepth: number;
  processedAddresses: number;
  discoveredAddresses: number;
  processedTransactions: number;
  queueSize: number;
  currentAddress: string | null;
  elapsedMs: number;
}

export interface JobRecord<P = unknown, R = unknown> {
  id: string;
  kind: ExplorationJobKind;
  status: ExplorationJobStatus;
  params: P;
  progress: JobProgress | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Present once the job finished (also for cancelled jobs that produced a partial result). */
  result?: R;
}

export interface JobContext {
  signal: AbortSignal;
  report(progress: JobProgress): void;
}

export type JobTask<R> = (ctx: JobContext) => Promise<{ result: R; cancelled?: boolean }>;

/**
 * Background job execution. The in-process implementation below is used until the BullMQ
 * worker (Phase 6) implements the same interface.
 */
export interface JobRunner {
  submit<P, R>(kind: ExplorationJobKind, params: P, task: JobTask<R>): JobRecord<P, R>;
  get(id: string): JobRecord | undefined;
  cancel(id: string): boolean;
  /** Subscribe to state changes (for SSE). Returns an unsubscribe function. */
  subscribe(id: string, listener: (job: JobRecord) => void): () => void;
}

export class InProcessJobRunner implements JobRunner {
  private readonly jobs = new Map<string, JobRecord & { controller: AbortController; task: JobTask<unknown> }>();
  private readonly listeners = new Map<string, Set<(job: JobRecord) => void>>();
  private readonly queue: string[] = [];
  private running = 0;

  constructor(
    private readonly options: { maxConcurrent: number; maxRetained: number } = { maxConcurrent: 2, maxRetained: 100 },
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  submit<P, R>(kind: ExplorationJobKind, params: P, task: JobTask<R>): JobRecord<P, R> {
    const job = {
      id: randomUUID(),
      kind,
      status: "queued" as ExplorationJobStatus,
      params,
      progress: null,
      error: null,
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      controller: new AbortController(),
      task: task as JobTask<unknown>,
    };
    this.jobs.set(job.id, job);
    this.queue.push(job.id);
    this.evict();
    this.pump();
    return this.view(job) as JobRecord<P, R>;
  }

  get(id: string) {
    const j = this.jobs.get(id);
    return j ? this.view(j) : undefined;
  }

  cancel(id: string): boolean {
    const j = this.jobs.get(id);
    if (!j || j.finishedAt !== null) return false;
    if (j.status === "queued") {
      this.queue.splice(this.queue.indexOf(id), 1);
      j.status = "cancelled";
      j.finishedAt = this.now();
      this.emit(j);
      return true;
    }
    j.controller.abort(new DOMException("cancelled by user", "AbortError"));
    return true;
  }

  subscribe(id: string, listener: (job: JobRecord) => void) {
    const set = this.listeners.get(id) ?? new Set();
    set.add(listener);
    this.listeners.set(id, set);
    return () => set.delete(listener);
  }

  /** Public snapshot without internal fields. */
  private view(j: JobRecord): JobRecord {
    return {
      id: j.id,
      kind: j.kind,
      status: j.status,
      params: j.params,
      progress: j.progress,
      error: j.error,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      ...(j.result !== undefined ? { result: j.result } : {}),
    };
  }

  private emit(j: JobRecord) {
    for (const l of this.listeners.get(j.id) ?? []) l(this.view(j));
  }

  private pump() {
    while (this.running < this.options.maxConcurrent && this.queue.length) {
      const id = this.queue.shift()!;
      const j = this.jobs.get(id);
      if (!j || j.status !== "queued") continue;
      this.running++;
      j.status = "running";
      j.startedAt = this.now();
      this.emit(j);
      let lastEmit = 0;
      j.task({
        signal: j.controller.signal,
        report: (p) => {
          j.progress = p;
          const t = Date.now();
          if (t - lastEmit > 250) {
            lastEmit = t;
            this.emit(j);
          }
        },
      })
        .then(({ result, cancelled }) => {
          j.result = result;
          j.status = cancelled || j.controller.signal.aborted ? "cancelled" : "completed";
        })
        .catch((e: unknown) => {
          j.status = j.controller.signal.aborted ? "cancelled" : "failed";
          j.error = e instanceof Error ? e.message : String(e);
        })
        .finally(() => {
          j.finishedAt = this.now();
          this.running--;
          this.emit(j);
          this.listeners.delete(j.id);
          this.pump();
        });
    }
  }

  private evict() {
    if (this.jobs.size <= this.options.maxRetained) return;
    for (const [id, j] of this.jobs) {
      if (this.jobs.size <= this.options.maxRetained) break;
      if (j.finishedAt !== null) this.jobs.delete(id);
    }
  }
}
