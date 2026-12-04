import type { ProviderId } from "@/domain/models";
import type { RateLimitRule } from "@/server/infra/rate-limiter";
import type { BitcoinDataProvider, Capability } from "./types";

export interface ProviderRegistration {
  provider: BitcoinDataProvider;
  enabled: boolean;
  /** Outbound request rate limit for this provider. */
  rateLimit: RateLimitRule;
}

/** Holds provider instances and their per-provider settings. No selection logic. */
export class ProviderRegistry {
  private readonly entries = new Map<ProviderId, ProviderRegistration>();

  register(reg: ProviderRegistration): this {
    if (this.entries.has(reg.provider.id)) throw new Error(`provider ${reg.provider.id} already registered`);
    this.entries.set(reg.provider.id, reg);
    return this;
  }

  get(id: ProviderId): ProviderRegistration | undefined {
    return this.entries.get(id);
  }

  list(): ProviderRegistration[] {
    return [...this.entries.values()];
  }

  /**
   * Enabled providers supporting `capability`, ordered by `priority` (ids not listed
   * in `priority` are excluded — priority lists are explicit opt-in per capability).
   */
  forCapability(capability: Capability, priority: readonly ProviderId[]): ProviderRegistration[] {
    const out: ProviderRegistration[] = [];
    for (const id of priority) {
      const reg = this.entries.get(id);
      if (reg && reg.enabled && reg.provider.capabilities[capability]) out.push(reg);
    }
    return out;
  }
}
