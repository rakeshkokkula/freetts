import { chunkText } from '../lang.ts';
import { joinAudio } from '../audio.ts';
import type { Provider, SpeakResult } from '../types.ts';
import { LOCALE, call, escapeXml, ratePercent, requireKey } from './http.ts';
import { MS_VOICES } from './microsoft-voices.ts';

export const azure: Provider = {
  id: 'azure',
  name: 'Azure AI Speech',
  needsKey: true,
  needsRegion: true,
  freeTier: 'F0 tier: 0.5M neural characters / month.',
  signupUrl: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices',
  monthlyCharLimit: 500_000,
  languages: ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'],
  voiceFor: (lang, gender) => MS_VOICES[lang]?.[gender],
  async synthesize(req, key, signal) {
    const k = requireKey(key, 'Azure');
    const region = k.region || 'centralindia';
    const voice = req.nativeVoice ?? MS_VOICES[req.lang][req.gender];
    const parts: SpeakResult[] = [];
    for (const chunk of chunkText(req.text, 3000)) {
      const ssml =
        `<speak version='1.0' xml:lang='${LOCALE[req.lang]}'><voice name='${escapeXml(voice)}'>` +
        `<prosody rate='${ratePercent(req.speed)}'>${escapeXml(chunk)}</prosody></voice></speak>`;
      const res = await call(
        `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
        {
          method: 'POST',
          headers: {
            'Ocp-Apim-Subscription-Key': k.value,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
            'User-Agent': 'freetts',
          },
          body: ssml,
        },
        signal,
      );
      parts.push({ format: 'mp3', voice, audio: Buffer.from(await res.arrayBuffer()) });
    }
    return joinAudio(parts);
  },
};
