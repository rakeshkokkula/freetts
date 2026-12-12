import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinAudio, parseWav, pcmToWav, toFormat } from '../src/audio.ts';

test('wraps pcm in a wav header and reads it back', () => {
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0]);
  const wav = pcmToWav(pcm, 24000);
  const info = parseWav(wav);
  assert.equal(info.sampleRate, 24000);
  assert.equal(info.channels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.deepEqual(info.data, pcm);
});

test('joins wav pieces into one valid file', () => {
  const a = pcmToWav(Buffer.from([1, 0]), 22050);
  const b = pcmToWav(Buffer.from([2, 0, 3, 0]), 22050);
  const joined = joinAudio([
    { audio: a, format: 'wav', voice: 'v' },
    { audio: b, format: 'wav', voice: 'v' },
  ]);
  const info = parseWav(joined.audio);
  assert.equal(info.sampleRate, 22050);
  assert.deepEqual(info.data, Buffer.from([1, 0, 2, 0, 3, 0]));
});

test('pcm converts to wav without ffmpeg', async () => {
  const out = await toFormat({ audio: Buffer.from([0, 0, 1, 0]), format: 'pcm', sampleRate: 24000, voice: 'v' }, 'wav');
  assert.equal(out.format, 'wav');
  assert.equal(parseWav(out.audio).data.length, 4);
});
