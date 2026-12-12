import { LANGS, type Gender, type Lang } from './types.ts';

/** Unicode blocks for each Indian script. Devanagari is read as Hindi (Marathi shares it; pass language:"mr" to choose it). */
const SCRIPTS: Array<[Lang, number, number]> = [
  ['te', 0x0c00, 0x0c7f],
  ['hi', 0x0900, 0x097f],
  ['ta', 0x0b80, 0x0bff],
  ['kn', 0x0c80, 0x0cff],
  ['ml', 0x0d00, 0x0d7f],
  ['bn', 0x0980, 0x09ff],
  ['gu', 0x0a80, 0x0aff],
];

/** Guess the language from the script most of the letters are written in. Latin or anything else counts as English. */
export function detectLang(text: string): Lang {
  const counts = new Map<Lang, number>();
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    for (const [lang, lo, hi] of SCRIPTS) {
      if (cp >= lo && cp <= hi) {
        counts.set(lang, (counts.get(lang) ?? 0) + 1);
        break;
      }
    }
  }
  let best: Lang = 'en';
  let bestCount = 0;
  for (const [lang, n] of counts) {
    if (n > bestCount) {
      best = lang;
      bestCount = n;
    }
  }
  return best;
}

export function isLang(x: unknown): x is Lang {
  return typeof x === 'string' && (LANGS as readonly string[]).includes(x);
}

/** Accepts "te", "te-IN", "TE_in", "telugu". */
export function normalizeLang(x: unknown): Lang | undefined {
  if (typeof x !== 'string' || !x) return undefined;
  const lower = x.toLowerCase();
  const names: Record<string, Lang> = {
    telugu: 'te', hindi: 'hi', tamil: 'ta', kannada: 'kn', malayalam: 'ml',
    bengali: 'bn', bangla: 'bn', marathi: 'mr', gujarati: 'gu', english: 'en',
  };
  if (names[lower]) return names[lower];
  const code = lower.split(/[-_]/)[0];
  return isLang(code) ? code : undefined;
}

/** OpenAI voice names, mapped to a gender so OpenAI clients work unchanged. */
const OPENAI_VOICES: Record<string, Gender> = {
  alloy: 'female', nova: 'female', shimmer: 'female', coral: 'female', sage: 'female',
  ballad: 'male', echo: 'male', onyx: 'male', ash: 'male', fable: 'male', verse: 'male',
};

export interface ParsedVoice {
  gender: Gender;
  lang?: Lang;
  /** Set for "provider:voiceName". */
  provider?: string;
  nativeVoice?: string;
}

/**
 * Voice strings the API accepts:
 *   "auto" / "" / "female" / "male"     gender only, language from the text
 *   "te-female", "hi-male"              language + gender
 *   "alloy", "onyx", ...                OpenAI names, mapped to a gender
 *   "azure:te-IN-MohanNeural"           pin one provider and one of its own voices
 */
export function parseVoice(voice: unknown, knownProviders: readonly string[]): ParsedVoice {
  const v = typeof voice === 'string' ? voice.trim() : '';
  if (!v || v === 'auto') return { gender: 'female' };

  const colon = v.indexOf(':');
  if (colon > 0) {
    const provider = v.slice(0, colon).toLowerCase();
    const nativeVoice = v.slice(colon + 1);
    if (knownProviders.includes(provider) && nativeVoice) {
      // "te-IN-MohanNeural" carries its language in the prefix.
      return { gender: 'female', provider, nativeVoice, lang: normalizeLang(nativeVoice) };
    }
  }

  const lower = v.toLowerCase();
  if (lower === 'female' || lower === 'male') return { gender: lower };
  if (OPENAI_VOICES[lower]) return { gender: OPENAI_VOICES[lower] };

  const m = /^([a-z]{2})[-_](female|male)$/.exec(lower);
  if (m && isLang(m[1])) return { lang: m[1], gender: m[2] as Gender };

  throw new Error(
    `Unknown voice "${v}". Use "auto", "female", "male", "<lang>-female" / "<lang>-male" (e.g. "te-female"), an OpenAI voice name, or "<provider>:<voice>".`,
  );
}

/** Split long text at sentence ends (including the Devanagari danda) so each piece stays under a provider's limit. */
export function chunkText(text: string, max: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean ? [clean] : [];
  const sentences = clean.match(/[^.!?।॥\n]+[.!?।॥]*\s*/g) ?? [clean];
  const chunks: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = '';
  };
  for (const s of sentences) {
    if (s.length > max) {
      push();
      // A single sentence longer than the limit: break it at spaces.
      let rest = s;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(' ', max);
        if (cut <= 0) cut = max;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut);
      }
      cur = rest;
    } else if (cur.length + s.length > max) {
      push();
      cur = s;
    } else {
      cur += s;
    }
  }
  push();
  return chunks;
}
