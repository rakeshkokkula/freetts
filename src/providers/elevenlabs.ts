import { chunkText } from '../lang.ts';
import { joinAudio } from '../audio.ts';
import { LANGS as ALL_LANGS, type Gender, type Provider, type SpeakResult } from '../types.ts';
import { call, requireKey } from './http.ts';

/**
 * ElevenLabs. eleven_multilingual_v2 covers English, Hindi and Tamil but not Telugu,
 * so the router only sends those languages here. eleven_v3 speaks all of FreeTTS's languages (tested: te hi ta kn ml bn mr gu en),
 * so with ELEVENLABS_MODEL=eleven_v3 every language is on unless ELEVENLABS_LANGS narrows it.
 */
const MODEL = process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2';
const DEFAULT_LANGS = MODEL.startsWith('eleven_v3') ? ALL_LANGS.join(',') : 'en,hi,ta';
const LANGS = (process.env.ELEVENLABS_LANGS || DEFAULT_LANGS).split(',').map((s) => s.trim()) as Provider['languages'][number][];
// Models that accept a language_code: send the detected language so short or mixed text is read in the right language.
const TAKES_LANGUAGE_CODE = /^eleven_(v3|flash_v2_5|turbo_v2_5)/.test(MODEL);
const VOICES: Record<Gender, string> = {
  // Current built-in voices; these work on the free plan (Voice Library voices need a paid plan over the API).
  female: process.env.ELEVENLABS_FEMALE_VOICE || 'EXAVITQu4vr4xnSDxMaL', // Sarah
  male: process.env.ELEVENLABS_MALE_VOICE || 'JBFqnCBsd6RMkjVDRZzb', // George
};

export const elevenlabs: Provider = {
  id: 'elevenlabs',
  name: 'ElevenLabs',
  needsKey: true,
  freeTier: 'Free plan: 10k credits (about 10k characters) / month.',
  signupUrl: 'https://elevenlabs.io/app/settings/api-keys',
  monthlyCharLimit: 10_000,
  languages: LANGS,
  voiceFor: (_lang, gender) => VOICES[gender],
  async synthesize(req, key, signal) {
    const k = requireKey(key, 'ElevenLabs');
    const voiceId = req.nativeVoice ?? VOICES[req.gender];
    const parts: SpeakResult[] = [];
    for (const chunk of chunkText(req.text, 2500)) {
      const res = await call(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'xi-api-key': k.value, Accept: 'audio/mpeg' },
          body: JSON.stringify({
            text: chunk,
            model_id: MODEL,
            ...(TAKES_LANGUAGE_CODE ? { language_code: req.lang } : {}),
            voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: Math.min(1.2, Math.max(0.7, req.speed)) },
          }),
        },
        signal,
      );
      parts.push({ format: 'mp3', voice: voiceId, audio: Buffer.from(await res.arrayBuffer()) });
    }
    return joinAudio(parts);
  },
};
