export const LANGS = ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export type Gender = 'female' | 'male';

/** Formats a client may ask for (same set as OpenAI's /v1/audio/speech). */
export const OUTPUT_FORMATS = ['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** Formats providers hand back. `pcm` is always 16-bit little-endian mono. */
export type NativeFormat = 'mp3' | 'wav' | 'pcm';

export interface SpeakRequest {
  text: string;
  lang: Lang;
  gender: Gender;
  /** Provider-specific voice name, set when the client pinned one ("azure:te-IN-MohanNeural"). */
  nativeVoice?: string;
  /** 1.0 = normal. */
  speed: number;
}

export interface SpeakResult {
  audio: Buffer;
  format: NativeFormat;
  /** Sample rate, only needed for raw pcm. */
  sampleRate?: number;
  voice: string;
}

export interface ProviderKey {
  id: string;
  provider: string;
  value: string;
  /** Azure needs a region such as "centralindia". */
  region?: string;
  label?: string;
  createdAt: string;
}

export interface Provider {
  id: string;
  name: string;
  needsKey: boolean;
  /** Free-tier summary shown on the dashboard. */
  freeTier: string;
  signupUrl: string;
  /** Default monthly character cap per key, used to stop before the free tier runs out. */
  monthlyCharLimit?: number;
  needsRegion?: boolean;
  languages: readonly Lang[];
  voiceFor(lang: Lang, gender: Gender): string | undefined;
  synthesize(req: SpeakRequest, key: ProviderKey | undefined, signal: AbortSignal): Promise<SpeakResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** HTTP status from the provider, if any. Drives how long the key cools down. */
    public status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
