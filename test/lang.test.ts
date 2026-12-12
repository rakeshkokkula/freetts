import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkText, detectLang, normalizeLang, parseVoice } from '../src/lang.ts';

const IDS = ['azure', 'google', 'sarvam'];

test('detects language from script', () => {
  assert.equal(detectLang('నమస్కారం, ఎలా ఉన్నారు?'), 'te');
  assert.equal(detectLang('नमस्ते दुनिया'), 'hi');
  assert.equal(detectLang('வணக்கம்'), 'ta');
  assert.equal(detectLang('ನಮಸ್ಕಾರ'), 'kn');
  assert.equal(detectLang('Hello world'), 'en');
  // Mixed text goes with the majority script.
  assert.equal(detectLang('Claude Code తో ఉచితంగా reels చేయండి'), 'te');
});

test('normalizes language names', () => {
  assert.equal(normalizeLang('te-IN'), 'te');
  assert.equal(normalizeLang('Telugu'), 'te');
  assert.equal(normalizeLang('xx'), undefined);
});

test('parses voice strings', () => {
  assert.deepEqual(parseVoice(undefined, IDS), { gender: 'female' });
  assert.deepEqual(parseVoice('male', IDS), { gender: 'male' });
  assert.deepEqual(parseVoice('onyx', IDS), { gender: 'male' });
  assert.deepEqual(parseVoice('te-male', IDS), { gender: 'male', lang: 'te' });
  assert.deepEqual(parseVoice('azure:te-IN-MohanNeural', IDS), {
    gender: 'female',
    provider: 'azure',
    nativeVoice: 'te-IN-MohanNeural',
    lang: 'te',
  });
  assert.throws(() => parseVoice('robot', IDS), /Unknown voice/);
});

test('chunks long text at sentence ends without losing words', () => {
  const text = 'ఇది మొదటి వాక్యం. ఇది రెండవ వాక్యం! और यह तीसरा है। Fourth one?';
  const chunks = chunkText(text, 25);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 25));
  assert.equal(chunks.join(' ').replace(/\s+/g, ' '), text);
  assert.deepEqual(chunkText('short', 100), ['short']);
  assert.deepEqual(chunkText('   ', 100), []);
});

test('breaks a sentence longer than the limit at spaces', () => {
  const chunks = chunkText('one two three four five six seven', 10);
  assert.ok(chunks.every((c) => c.length <= 10));
  assert.equal(chunks.join(' '), 'one two three four five six seven');
});
