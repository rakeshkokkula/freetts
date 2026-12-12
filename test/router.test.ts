import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AllProvidersFailed, Router } from '../src/router.ts';
import { Store, usageId } from '../src/store.ts';
import { ProviderError, type Lang, type Provider, type SpeakRequest } from '../src/types.ts';

function fake(id: string, opts: { needsKey?: boolean; fail?: number; langs?: Lang[]; limit?: number } = {}) {
  const calls: Array<string | undefined> = [];
  const p: Provider = {
    id,
    name: id,
    needsKey: opts.needsKey ?? false,
    freeTier: '',
    signupUrl: '',
    monthlyCharLimit: opts.limit,
    languages: opts.langs ?? ['te', 'en'],
    voiceFor: () => 'v',
    async synthesize(_req, key) {
      calls.push(key?.value);
      if (opts.fail) throw new ProviderError('boom', opts.fail);
      return { audio: Buffer.from(id), format: 'mp3', voice: 'v' };
    },
  };
  return { p, calls };
}

const req = (text = 'నమస్కారం', lang: Lang = 'te'): SpeakRequest => ({ text, lang, gender: 'female', speed: 1 });

test('uses the first provider that works', async () => {
  const a = fake('a', { fail: 500 });
  const b = fake('b');
  const store = new Store();
  const r = await new Router(store, [a.p, b.p]).speak(req());
  assert.equal(r.provider, 'b');
  assert.equal(r.attempts.length, 1);
  assert.equal(store.usage(usageId('b')).chars, 8);
  assert.equal(store.usage(usageId('a')).failures, 1);
});

test('rotates through keys and skips providers without keys', async () => {
  const none = fake('none', { needsKey: true });
  const keyed = fake('keyed', { needsKey: true });
  const store = new Store();
  store.addKey('keyed', 'k1');
  const r = await new Router(store, [none.p, keyed.p]).speak(req());
  assert.equal(r.provider, 'keyed');
  assert.deepEqual(none.calls, []);
  assert.deepEqual(keyed.calls, ['k1']);
});

test('a rate-limited key cools down and is skipped next time', async () => {
  const a = fake('a', { fail: 429 });
  const b = fake('b');
  const router = new Router(new Store(), [a.p, b.p]);
  await router.speak(req());
  await router.speak(req());
  assert.equal(a.calls.length, 1);
  assert.ok(router.cooldownUntil(usageId('a')));
});

test('a 400 does not bench the key', async () => {
  const a = fake('a', { fail: 400 });
  const b = fake('b');
  const router = new Router(new Store(), [a.p, b.p]);
  await router.speak(req());
  await router.speak(req());
  assert.equal(a.calls.length, 2);
});

test('stops using a key at its monthly character limit', async () => {
  const a = fake('a', { limit: 10 });
  const b = fake('b');
  const store = new Store();
  const router = new Router(store, [a.p, b.p]);
  assert.equal((await router.speak(req('12345678', 'en'))).provider, 'a');
  assert.equal((await router.speak(req('12345678', 'en'))).provider, 'b');
});

test('honours priority, disabled list, language support and pinning', async () => {
  const a = fake('a');
  const b = fake('b');
  const enOnly = fake('enonly', { langs: ['en'] });
  const store = new Store();
  const router = new Router(store, [a.p, b.p, enOnly.p]);
  store.data.priority = ['b', 'a'];
  assert.equal((await router.speak(req())).provider, 'b');
  store.data.disabled = ['b'];
  assert.equal((await router.speak(req())).provider, 'a');
  assert.equal((await router.speak(req('hi', 'en'), 'enonly')).provider, 'enonly');
  await assert.rejects(router.speak(req(), 'enonly'), /does not support/);
});

test('reports every attempt when all fail', async () => {
  const a = fake('a', { fail: 500 });
  const b = fake('b', { needsKey: true });
  await assert.rejects(new Router(new Store(), [a.p, b.p]).speak(req()), (e: unknown) => {
    assert.ok(e instanceof AllProvidersFailed);
    assert.deepEqual(e.attempts.map((x) => x.provider), ['a', 'b']);
    return true;
  });
});
