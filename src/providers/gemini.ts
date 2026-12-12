import { chunkText } from '../lang.ts';
import { joinAudio } from '../audio.ts';
import { ProviderError, type Gender, type Provider, type SpeakResult } from '../types.ts';
import { call, requireKey } from './http.ts';

/** Gemini's speech-output model. The name changes as Google ships new versions, so it can be set with GEMINI_TTS_MODEL. */
const MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const VOICES: Record<Gender, string> = { female: 'Kore', male: 'Charon' };

export const gemini: Provider = {
  id: 'gemini',
  name: 'Google Gemini TTS',
  needsKey: true,
  freeTier: 'Free tier on an AI Studio key (small daily request cap).',
  signupUrl: 'https://aistudio.google.com/apikey',
  languages: ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'],
  voiceFor: (_lang, gender) => VOICES[gender],
  async synthesize(req, key, signal) {
    const k = requireKey(key, 'Gemini');
    const voice = req.nativeVoice ?? VOICES[req.gender];
    const parts: SpeakResult[] = [];
    for (const chunk of chunkText(req.text, 2000)) {
      const res = await call(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k.value },
          body: JSON.stringify({
            contents: [{ parts: [{ text: chunk }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
            },
          }),
        },
        signal,
      );
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
      };
      const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!inline?.data) throw new ProviderError('Gemini returned no audio');
      // mimeType looks like "audio/L16;codec=pcm;rate=24000".
      const rate = Number(/rate=(\d+)/.exec(inline.mimeType ?? '')?.[1] ?? 24000);
      parts.push({ format: 'pcm', sampleRate: rate, voice, audio: Buffer.from(inline.data, 'base64') });
    }
    return joinAudio(parts);
  },
};
