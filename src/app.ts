import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { CONTENT_TYPES, toFormat } from './audio.ts';
import { detectLang, normalizeLang, parseVoice } from './lang.ts';
import { AllProvidersFailed, type Router } from './router.ts';
import { monthKey, usageId, type Store } from './store.ts';
import { LANGS, OUTPUT_FORMATS, type OutputFormat } from './types.ts';

const MAX_INPUT_CHARS = Number(process.env.MAX_INPUT_CHARS || 20_000);
/** Model names OpenAI clients send; all of them mean "let the router choose". */
const AUTO_MODELS = new Set(['', 'auto', 'tts-1', 'tts-1-hd', 'gpt-4o-mini-tts']);

function oaiError(res: Response, status: number, message: string, type = 'invalid_request_error', extra?: object) {
  res.status(status).json({ error: { message, type, ...extra } });
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const mask = (v: string) => (v.length <= 8 ? '****' : `${v.slice(0, 4)}…${v.slice(-4)}`);

export function createApp(store: Store, router: Router) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Lets browser-based tools on other local ports call the API.
  app.use('/v1', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Api-Key');
    res.setHeader('Access-Control-Expose-Headers', 'X-Routed-Via, X-Voice, X-Language, X-Audio-Format, X-Failover-Attempts');
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });

  const auth = (req: Request, res: Response, next: NextFunction) => {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.get('x-api-key') ?? '').trim();
    if (!token || !sameSecret(token, store.data.unifiedKey)) {
      return oaiError(res, 401, 'Missing or wrong API key. Use the unified key printed when the server started (also in data/store.json).', 'authentication_error');
    }
    next();
  };

  // ---------- OpenAI-compatible API ----------

  app.post('/v1/audio/speech', auth, async (req, res) => {
    const body = req.body ?? {};
    const text = typeof body.input === 'string' ? body.input : '';
    if (!text.trim()) return oaiError(res, 400, '"input" is required');
    if ([...text].length > MAX_INPUT_CHARS) return oaiError(res, 400, `"input" is longer than ${MAX_INPUT_CHARS} characters`);

    const format: OutputFormat = body.response_format ?? 'mp3';
    if (!OUTPUT_FORMATS.includes(format)) return oaiError(res, 400, `"response_format" must be one of ${OUTPUT_FORMATS.join(', ')}`);

    const speed = body.speed === undefined ? 1 : Number(body.speed);
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) return oaiError(res, 400, '"speed" must be between 0.25 and 4');

    const ids = router.providers.map((p) => p.id);
    let voice;
    try {
      voice = parseVoice(body.voice, ids);
    } catch (e) {
      return oaiError(res, 400, (e as Error).message);
    }

    const model = String(body.model ?? '').toLowerCase();
    let pin = voice.provider;
    if (!AUTO_MODELS.has(model)) {
      if (!ids.includes(model)) return oaiError(res, 400, `Unknown model "${body.model}". Use "auto" or one of: ${ids.join(', ')}`);
      if (pin && pin !== model) return oaiError(res, 400, `Voice pins provider "${pin}" but model is "${model}"`);
      pin = model;
    }

    const explicitLang = body.language === undefined ? undefined : normalizeLang(body.language);
    if (body.language !== undefined && !explicitLang) return oaiError(res, 400, `"language" must be one of ${LANGS.join(', ')}`);
    const lang = explicitLang ?? voice.lang ?? detectLang(text);

    try {
      const result = await router.speak({ text, lang, gender: voice.gender, nativeVoice: voice.nativeVoice, speed }, pin);
      const out = await toFormat(result, format);
      res.setHeader('Content-Type', CONTENT_TYPES[out.format]);
      res.setHeader('X-Routed-Via', result.provider);
      res.setHeader('X-Voice', result.voice);
      res.setHeader('X-Language', lang);
      res.setHeader('X-Audio-Format', out.format);
      res.setHeader('X-Failover-Attempts', String(result.attempts.length));
      res.send(out.audio);
    } catch (e) {
      if (e instanceof AllProvidersFailed) {
        return oaiError(res, 503, `${e.message}${e.attempts.length ? ': ' + e.attempts.map((a) => `${a.provider} - ${a.error}`).join('; ') : ''}`, 'provider_error', {
          attempts: e.attempts,
        });
      }
      console.error(e);
      return oaiError(res, 500, (e as Error).message, 'server_error');
    }
  });

  app.get('/v1/models', auth, (_req, res) => {
    const created = Math.floor(Date.now() / 1000);
    res.json({
      object: 'list',
      data: [{ id: 'auto', object: 'model', created, owned_by: 'freetts' }, ...router.providers.map((p) => ({ id: p.id, object: 'model', created, owned_by: p.name }))],
    });
  });

  app.get('/v1/voices', auth, (_req, res) => {
    res.json({
      aliases: LANGS.flatMap((l) => [`${l}-female`, `${l}-male`]),
      providers: router.providers.map((p) => ({
        id: p.id,
        voices: p.languages.flatMap((l) => (['female', 'male'] as const).map((g) => ({ alias: `${l}-${g}`, voice: p.voiceFor(l, g) }))),
      })),
    });
  });

  // ---------- Dashboard API (same unified key) ----------

  app.get('/api/providers', auth, (_req, res) => {
    const order = router.ordered().map((p) => p.id);
    const month = monthKey();
    res.json({
      month,
      order,
      providers: router.providers.map((p) => {
        const slots = p.needsKey ? store.keysFor(p.id) : [undefined];
        return {
          id: p.id,
          name: p.name,
          needsKey: p.needsKey,
          needsRegion: !!p.needsRegion,
          freeTier: p.freeTier,
          signupUrl: p.signupUrl,
          languages: p.languages,
          enabled: !store.data.disabled.includes(p.id),
          rank: order.indexOf(p.id),
          keys: slots.map((k) => {
            const id = usageId(p.id, k);
            return {
              id: k?.id ?? 'free',
              label: k?.label ?? (k ? mask(k.value) : 'no key needed'),
              masked: k ? mask(k.value) : '',
              region: k?.region,
              usage: store.usage(id, month),
              limit: router.limitFor(p, k) ?? null,
              coolingUntil: router.cooldownUntil(id) ?? null,
            };
          }),
        };
      }),
    });
  });

  app.post('/api/keys', auth, (req, res) => {
    const { provider, value, region, label, limit } = req.body ?? {};
    const p = router.providers.find((x) => x.id === provider);
    if (!p) return oaiError(res, 400, 'Unknown provider');
    if (!p.needsKey) return oaiError(res, 400, `${p.name} does not use keys`);
    if (typeof value !== 'string' || !value.trim()) return oaiError(res, 400, '"value" is required');
    const key = store.addKey(p.id, value, region, label);
    if (Number(limit) > 0) {
      store.data.limits[key.id] = Number(limit);
      store.save();
    }
    res.status(201).json({ id: key.id });
  });

  app.delete('/api/keys/:id', auth, (req, res) => {
    if (!store.removeKey(req.params.id)) return oaiError(res, 404, 'No such key');
    res.sendStatus(204);
  });

  app.put('/api/settings', auth, (req, res) => {
    const ids = router.providers.map((p) => p.id);
    const { priority, disabled } = req.body ?? {};
    if (priority !== undefined) {
      if (!Array.isArray(priority) || priority.some((x) => !ids.includes(x))) return oaiError(res, 400, '"priority" must list provider ids');
      store.data.priority = priority;
    }
    if (disabled !== undefined) {
      if (!Array.isArray(disabled) || disabled.some((x) => !ids.includes(x))) return oaiError(res, 400, '"disabled" must list provider ids');
      store.data.disabled = disabled;
    }
    store.save();
    res.sendStatus(204);
  });

  // ---------- Dashboard page ----------
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  return app;
}
