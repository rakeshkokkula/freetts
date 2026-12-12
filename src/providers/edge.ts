import { createHash, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { chunkText } from '../lang.ts';
import { ProviderError, type Provider, type SpeakRequest, type SpeakResult } from '../types.ts';
import { joinAudio } from '../audio.ts';
import { escapeXml, ratePercent } from './http.ts';
import { MS_VOICES } from './microsoft-voices.ts';

/**
 * Microsoft Edge "Read aloud" voices. No account or key.
 * This is the service the Edge browser uses; it is not an official public API,
 * so Microsoft can change or block it at any time. Keep a keyed provider as a fallback.
 */
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '130.0.2849.68';
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];
const WSS_URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

/** The service checks a token derived from the current time, rounded down to 5 minutes. */
function secMsGec(): string {
  const WIN_EPOCH = 11644473600n;
  let seconds = BigInt(Math.floor(Date.now() / 1000)) + WIN_EPOCH;
  seconds -= seconds % 300n;
  const ticks = seconds * 10_000_000n;
  return createHash('sha256').update(`${ticks}${TRUSTED_CLIENT_TOKEN}`, 'ascii').digest('hex').toUpperCase();
}

function timestamp(): string {
  return new Date().toUTCString().replace('GMT', 'GMT+0000 (Coordinated Universal Time)');
}

function synthesizeChunk(text: string, voice: string, speed: number, signal: AbortSignal): Promise<Buffer> {
  const connectionId = randomUUID().replace(/-/g, '');
  const url = `${WSS_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=1-${CHROMIUM_FULL_VERSION}&ConnectionId=${connectionId}`;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'Accept-Encoding': 'gzip, deflate, br',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
      },
    });
    const audio: Buffer[] = [];
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      ws.removeAllListeners();
      ws.on('error', () => {});
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else if (!audio.length) reject(new ProviderError('Edge returned no audio'));
      else resolve(Buffer.concat(audio));
    };
    const onAbort = () => finish(new ProviderError('Timed out'));
    signal.addEventListener('abort', onAbort);

    ws.on('unexpected-response', (_req, res) => finish(new ProviderError(`Edge refused the connection (HTTP ${res.statusCode})`, res.statusCode)));
    ws.on('error', (e) => finish(new ProviderError(`Edge connection error: ${e.message}`)));
    ws.on('close', () => finish(audio.length ? undefined : new ProviderError('Edge closed the connection before sending audio')));

    ws.on('open', () => {
      ws.send(
        `X-Timestamp:${timestamp()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          JSON.stringify({
            context: {
              synthesis: {
                audio: {
                  metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                  outputFormat: OUTPUT_FORMAT,
                },
              },
            },
          }),
      );
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
        `<voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='${ratePercent(speed)}' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
      ws.send(
        `X-RequestId:${randomUUID().replace(/-/g, '')}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp()}Z\r\nPath:ssml\r\n\r\n${ssml}`,
      );
    });

    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        // 2-byte big-endian header length, the header text, then audio bytes.
        const headerLen = data.readUInt16BE(0);
        const header = data.subarray(2, 2 + headerLen).toString();
        if (header.includes('Path:audio')) {
          const body = data.subarray(2 + headerLen);
          if (body.length) audio.push(body);
        }
      } else if (data.toString().includes('Path:turn.end')) {
        finish();
      }
    });
  });
}

export const edge: Provider = {
  id: 'edge',
  name: 'Microsoft Edge Read Aloud',
  needsKey: false,
  freeTier: 'No key. Unofficial service; it currently refuses outside clients (HTTP 403), so it is off by default.',
  signupUrl: 'https://github.com/rany2/edge-tts',
  languages: ['te', 'hi', 'ta', 'kn', 'ml', 'bn', 'mr', 'gu', 'en'],
  voiceFor: (lang, gender) => MS_VOICES[lang]?.[gender],
  async synthesize(req: SpeakRequest, _key, signal): Promise<SpeakResult> {
    const voice = req.nativeVoice ?? MS_VOICES[req.lang][req.gender];
    // About 1000 characters keeps each message well under the service's size limit, even for 3-byte Indic letters.
    const parts: SpeakResult[] = [];
    for (const chunk of chunkText(req.text, 1000)) {
      parts.push({ format: 'mp3', voice, audio: await synthesizeChunk(chunk, voice, req.speed, signal) });
    }
    return joinAudio(parts);
  },
};
