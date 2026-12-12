import { chunkText } from '../lang.ts';
import { joinAudio } from '../audio.ts';
import { ProviderError, type Gender, type Provider, type SpeakResult } from '../types.ts';
import { LOCALE, call, requireKey } from './http.ts';

/** Sarvam AI's Bulbul model, built for Indian languages. Model and speakers can be changed with env vars. */
const MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v2';
const SPEAKERS: Record<Gender, string> = {
  female: process.env.SARVAM_FEMALE_SPEAKER || 'anushka',
  male: process.env.SARVAM_MALE_SPEAKER || 'abhilash',
};

export const sarvam: Provider = {
  id: 'sarvam',
  name: 'Sarvam AI (Bulbul)',
  needsKey: true,
  freeTier: 'Free starting credits on sign-up.',
  signupUrl: 'https://dashboard.sarvam.ai',
  languages: ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'],
  voiceFor: (_lang, gender) => SPEAKERS[gender],
  async synthesize(req, key, signal) {
    const k = requireKey(key, 'Sarvam');
    const speaker = req.nativeVoice ?? SPEAKERS[req.gender];
    const parts: SpeakResult[] = [];
    for (const chunk of chunkText(req.text, 500)) {
      const res = await call(
        'https://api.sarvam.ai/text-to-speech',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'api-subscription-key': k.value },
          body: JSON.stringify({
            text: chunk,
            target_language_code: LOCALE[req.lang],
            speaker,
            model: MODEL,
            pace: Math.min(2, Math.max(0.3, req.speed)),
          }),
        },
        signal,
      );
      const json = (await res.json()) as { audios?: string[] };
      if (!json.audios?.length) throw new ProviderError('Sarvam returned no audio');
      for (const a of json.audios) parts.push({ format: 'wav', voice: speaker, audio: Buffer.from(a, 'base64') });
    }
    return joinAudio(parts);
  },
};
