import { chunkText } from '../lang.ts';
import { joinAudio } from '../audio.ts';
import { ProviderError, type Provider, type SpeakResult } from '../types.ts';
import { LOCALE, call, requireKey } from './http.ts';

/**
 * Google Cloud Text-to-Speech. Only the language and gender are sent unless a voice is pinned,
 * so Google picks its current default voice for that language instead of us hard-coding names that may be retired.
 */
export const google: Provider = {
  id: 'google',
  name: 'Google Cloud Text-to-Speech',
  needsKey: true,
  freeTier: 'Free each month: 4M standard or 1M WaveNet/Neural2 characters (billing account required).',
  signupUrl: 'https://console.cloud.google.com/apis/library/texttospeech.googleapis.com',
  monthlyCharLimit: 1_000_000,
  languages: ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'],
  voiceFor: (lang, gender) => `${LOCALE[lang]} (${gender}, Google default)`,
  async synthesize(req, key, signal) {
    const k = requireKey(key, 'Google');
    const voice = req.nativeVoice
      ? { languageCode: req.nativeVoice.split('-').slice(0, 2).join('-'), name: req.nativeVoice }
      : { languageCode: LOCALE[req.lang], ssmlGender: req.gender.toUpperCase() };
    const parts: SpeakResult[] = [];
    // The API limit is 5000 bytes per request; Indic letters are 3 bytes each in UTF-8.
    for (const chunk of chunkText(req.text, 1500)) {
      const res = await call(
        `https://texttospeech.googleapis.com/v1/text:synthesize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': k.value },
          body: JSON.stringify({
            input: { text: chunk },
            voice,
            audioConfig: { audioEncoding: 'MP3', speakingRate: Math.min(4, Math.max(0.25, req.speed)) },
          }),
        },
        signal,
      );
      const json = (await res.json()) as { audioContent?: string };
      if (!json.audioContent) throw new ProviderError('Google returned no audio');
      parts.push({ format: 'mp3', voice: voice.name ?? `${voice.languageCode}/${req.gender}`, audio: Buffer.from(json.audioContent, 'base64') });
    }
    return joinAudio(parts);
  },
};
