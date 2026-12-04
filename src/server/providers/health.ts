import type { ProviderId } from "@/domain/models";
import type { ProviderHealth } from "./types";

type Counters = Omit<ProviderHealth, "provider" | "displayName" | "enabled" | "capabilities" | "circuit" | "consecutiveFailures">;

/** Collects per-provider call statistics for monitoring and the health endpoint. */
export class ProviderHealthTracker {
  private readonly stats = new Map<ProviderId, Counters>();
  constructor(private readonly now: () => number = Date.now) {}

  private get(id: ProviderId): Counters {
    let s = this.stats.get(id);
    if (!s) {
      s = { successCount: 0, failureCount: 0, lastSuccessAt: null, lastFailureAt: null, lastError: null, avgLatencyMs: null, lastProbe: null };
      this.stats.set(id, s);
    }
    return s;
  }

  recordSuccess(id: ProviderId, latencyMs: number) {
    const s = this.get(id);
    s.successCount++;
    s.lastSuccessAt = Math.floor(this.now() / 1000);
    s.avgLatencyMs = s.avgLatencyMs === null ? latencyMs : Math.round(s.avgLatencyMs * 0.8 + latencyMs * 0.2);
  }

  recordFailure(id: ProviderId, error: string) {
    const s = this.get(id);
    s.failureCount++;
    s.lastFailureAt = Math.floor(this.now() / 1000);
    s.lastError = error;
  }

  recordProbe(id: ProviderId, probe: { ok: boolean; detail?: string; chainTipHeight?: number }) {
    this.get(id).lastProbe = { ...probe, at: Math.floor(this.now() / 1000) };
  }

  snapshot(id: ProviderId): Counters {
    return { ...this.get(id) };
  }
}
