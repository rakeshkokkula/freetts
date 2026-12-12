import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProviderKey } from './types.ts';

export interface Usage {
  chars: number;
  requests: number;
  failures: number;
}

export interface StoreData {
  /** The one key clients use. Provider keys never leave the server. */
  unifiedKey: string;
  keys: ProviderKey[];
  /** Provider ids in failover order. Providers missing from the list go last. */
  priority: string[];
  disabled: string[];
  /** Per-key character caps that override the provider's default. */
  limits: Record<string, number>;
  /** usage["2026-12"]["azure:<keyId>"] */
  usage: Record<string, Record<string, Usage>>;
}

export const monthKey = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** Usage is tracked per key; keyless providers use "free". */
export const usageId = (provider: string, key?: ProviderKey) => `${provider}:${key?.id ?? 'free'}`;

/**
 * A small JSON file store. Provider keys are kept in plain text inside data/store.json,
 * which is fine for a single-user local server but means the file must never be shared or committed.
 * Pass no path to keep everything in memory (tests).
 */
export class Store {
  data: StoreData;

  constructor(private path?: string) {
    if (path && existsSync(path)) {
      this.data = { ...Store.empty(), ...JSON.parse(readFileSync(path, 'utf8')) };
    } else {
      this.data = Store.empty();
      this.save();
    }
  }

  static empty(): StoreData {
    return {
      unifiedKey: `freetts-${randomBytes(24).toString('base64url')}`,
      keys: [],
      priority: [],
      disabled: [],
      limits: {},
      usage: {},
    };
  }

  /** Drop provider ids that no longer exist (e.g. the removed "edge"), so saved settings stay valid. */
  pruneProviders(ids: string[]) {
    const known = (x: string) => ids.includes(x);
    const { priority, disabled } = this.data;
    if (priority.every(known) && disabled.every(known)) return;
    this.data.priority = priority.filter(known);
    this.data.disabled = disabled.filter(known);
    this.save();
  }

  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.path);
  }

  keysFor(provider: string): ProviderKey[] {
    return this.data.keys.filter((k) => k.provider === provider);
  }

  addKey(provider: string, value: string, region?: string, label?: string): ProviderKey {
    const key: ProviderKey = { id: randomUUID().slice(0, 8), provider, value: value.trim(), createdAt: new Date().toISOString() };
    if (region?.trim()) key.region = region.trim();
    if (label?.trim()) key.label = label.trim();
    this.data.keys.push(key);
    this.save();
    return key;
  }

  removeKey(id: string): boolean {
    const before = this.data.keys.length;
    this.data.keys = this.data.keys.filter((k) => k.id !== id);
    delete this.data.limits[id];
    this.save();
    return this.data.keys.length < before;
  }

  usage(id: string, month = monthKey()): Usage {
    return this.data.usage[month]?.[id] ?? { chars: 0, requests: 0, failures: 0 };
  }

  record(id: string, chars: number, ok: boolean) {
    const month = monthKey();
    const m = (this.data.usage[month] ??= {});
    const u = (m[id] ??= { chars: 0, requests: 0, failures: 0 });
    if (ok) {
      u.chars += chars;
      u.requests += 1;
    } else {
      u.failures += 1;
    }
    this.save();
  }
}
