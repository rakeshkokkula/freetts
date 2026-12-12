import { usageId, type Store } from './store.ts';
import { ProviderError, type Provider, type ProviderKey, type SpeakRequest, type SpeakResult } from './types.ts';

export interface Attempt {
  provider: string;
  key?: string;
  error: string;
}

export interface RouteResult extends SpeakResult {
  provider: string;
  keyId?: string;
  attempts: Attempt[];
}

export class AllProvidersFailed extends Error {
  constructor(public attempts: Attempt[], message: string) {
    super(message);
  }
}

/** How long a key sits out after a failure, by HTTP status. */
export function cooldownMs(status?: number): number {
  if (status === 401 || status === 403) return 60 * 60_000; // bad or revoked key
  if (status === 402) return 6 * 60 * 60_000; // out of credits
  if (status === 429) return 60_000;
  if (status && status >= 400 && status < 500) return 0; // our request was wrong for this provider; the key is fine
  return 30_000; // 5xx, network, timeout
}

export class Router {
  /** usageId -> time the key may be used again. Kept in memory; a restart clears it. */
  private cooldowns = new Map<string, number>();

  constructor(
    private store: Store,
    public providers: Provider[],
    private timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS || 45_000),
  ) {}

  /** Providers in the configured order, enabled ones only. */
  ordered(): Provider[] {
    const prio = this.store.data.priority;
    const rank = (p: Provider) => {
      const i = prio.indexOf(p.id);
      return i === -1 ? prio.length + this.providers.indexOf(p) : i;
    };
    return [...this.providers].filter((p) => !this.store.data.disabled.includes(p.id)).sort((a, b) => rank(a) - rank(b));
  }

  cooldownUntil(id: string): number | undefined {
    const t = this.cooldowns.get(id);
    return t && t > Date.now() ? t : undefined;
  }

  limitFor(provider: Provider, key?: ProviderKey): number | undefined {
    return (key && this.store.data.limits[key.id]) || provider.monthlyCharLimit;
  }

  /** Keys (or the single keyless slot) that are not cooling down and have room left this month. */
  private usableSlots(p: Provider, chars: number, skipped: Attempt[]): Array<ProviderKey | undefined> {
    const slots: Array<ProviderKey | undefined> = p.needsKey ? this.store.keysFor(p.id) : [undefined];
    if (p.needsKey && !slots.length) return [];
    return slots.filter((key) => {
      const id = usageId(p.id, key);
      if (this.cooldownUntil(id)) {
        skipped.push({ provider: p.id, key: key?.id, error: 'cooling down after an error' });
        return false;
      }
      const limit = this.limitFor(p, key);
      if (limit && this.store.usage(id).chars + chars > limit) {
        skipped.push({ provider: p.id, key: key?.id, error: `monthly limit of ${limit} characters reached` });
        return false;
      }
      return true;
    });
  }

  /**
   * Try providers in order, and each provider's keys in order, until one returns audio.
   * `pin` restricts the attempt to one provider.
   */
  async speak(req: SpeakRequest, pin?: string): Promise<RouteResult> {
    const attempts: Attempt[] = [];
    let candidates = this.ordered();
    if (pin) {
      const p = this.providers.find((x) => x.id === pin);
      if (!p) throw new AllProvidersFailed([], `Unknown provider "${pin}"`);
      candidates = [p];
    }
    candidates = candidates.filter((p) => p.languages.includes(req.lang));
    if (!candidates.length) {
      throw new AllProvidersFailed([], pin ? `Provider "${pin}" does not support language "${req.lang}"` : `No enabled provider supports language "${req.lang}"`);
    }

    const chars = [...req.text].length;
    for (const p of candidates) {
      const slots = this.usableSlots(p, chars, attempts);
      if (p.needsKey && !this.store.keysFor(p.id).length) {
        attempts.push({ provider: p.id, error: 'no API key added' });
        continue;
      }
      for (const key of slots) {
        const id = usageId(p.id, key);
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), this.timeoutMs);
        try {
          const res = await p.synthesize(req, key, ac.signal);
          this.store.record(id, chars, true);
          return { ...res, provider: p.id, keyId: key?.id, attempts };
        } catch (e) {
          const status = e instanceof ProviderError ? e.status : undefined;
          const ms = cooldownMs(status);
          if (ms) this.cooldowns.set(id, Date.now() + ms);
          this.store.record(id, 0, false);
          attempts.push({ provider: p.id, key: key?.id, error: (e as Error).message });
        } finally {
          clearTimeout(timer);
        }
      }
    }
    throw new AllProvidersFailed(attempts, 'Every provider failed or was unavailable');
  }
}
