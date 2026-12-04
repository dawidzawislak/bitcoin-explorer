import type { CircuitState } from "@/server/providers/types";

export interface CircuitBreakerOptions {
  /** Consecutive failures before opening. */
  failureThreshold: number;
  /** How long to stay open before allowing a trial call (half-open). */
  resetTimeoutMs: number;
}

/**
 * Classic three-state circuit breaker (in-process).
 * closed → (N consecutive failures) → open → (reset timeout) → half_open
 * half_open → success → closed | failure → open
 * Only one trial call is let through while half-open.
 */
export class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAt = 0;
  private trialInFlight = false;

  constructor(
    private readonly options: CircuitBreakerOptions,
    private readonly now: () => number = Date.now,
  ) {}

  getState(): CircuitState {
    if (this.state === "open" && this.now() - this.openedAt >= this.options.resetTimeoutMs) {
      this.state = "half_open";
      this.trialInFlight = false;
    }
    return this.state;
  }

  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  /** Returns true if a call may proceed now (and reserves the half-open trial slot). */
  tryAcquire(): boolean {
    const s = this.getState();
    if (s === "closed") return true;
    if (s === "open") return false;
    if (this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = "closed";
    this.trialInFlight = false;
  }

  recordFailure(): void {
    this.consecutiveFailures++;
    this.trialInFlight = false;
    if (this.state === "half_open" || this.consecutiveFailures >= this.options.failureThreshold) {
      this.state = "open";
      this.openedAt = this.now();
    }
  }

  /** Releases a half-open slot without judging health (e.g. not_found responses). */
  recordNeutral(): void {
    if (this.state === "half_open") {
      this.state = "closed";
      this.consecutiveFailures = 0;
    }
    this.trialInFlight = false;
  }
}
