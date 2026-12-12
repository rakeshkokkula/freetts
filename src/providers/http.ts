import { ProviderError } from '../types.ts';

/** fetch() that turns non-2xx answers and network failures into ProviderError, with a short piece of the provider's message. */
export async function call(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (e) {
    if (signal.aborted) throw new ProviderError('Timed out');
    throw new ProviderError(`Network error: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      /* ignore */
    }
    throw new ProviderError(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`, res.status);
  }
  return res;
}

export function requireKey<T>(key: T | undefined, provider: string): T {
  if (!key) throw new ProviderError(`${provider} needs an API key`, 401);
  return key;
}

export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
}

/** 1.0 -> "+0%", 1.25 -> "+25%", 0.8 -> "-20%" (SSML prosody rate). */
export function ratePercent(speed: number): string {
  const pct = Math.round((speed - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/** BCP-47 locale for each language. */
export const LOCALE: Record<string, string> = {
  te: 'te-IN', hi: 'hi-IN', ta: 'ta-IN', kn: 'kn-IN', ml: 'ml-IN',
  bn: 'bn-IN', mr: 'mr-IN', gu: 'gu-IN', en: 'en-IN',
};
