# FreeTTS

**Website:** https://rakeshkokkula.github.io/freetts/ (listen to Telugu samples)

FreeTTS is a self-hosted router for text-to-speech. It puts the free tiers of several TTS providers behind one
OpenAI-compatible endpoint, `POST /v1/audio/speech`. It is built for Telugu, Hindi, the other major Indian
languages, and English.

- **One key.** Clients use one `freetts-…` key. The provider keys stay on the server.
- **Failover.** Providers are tried in your order. If one fails, hits a rate limit or uses up its free characters,
  the next one takes over. Each response's `X-Routed-Via` header says which provider answered.
- **Usage caps.** Characters are counted per key per month. A key stops being used before its free tier runs out.
- **Language from the text.** Telugu, Devanagari, Tamil, Kannada, Malayalam, Bengali and Gujarati script are
  detected automatically.
- **Dashboard** at `/`. Add keys, reorder providers, watch usage and try voices.

It is meant for personal use. Free tiers have no uptime guarantee, and you must follow each provider's terms.

## Providers

| id | Provider | Key | Free tier (check the provider's own page, they change) | Languages |
|---|---|---|---|---|
| `azure` | Azure AI Speech | key + region | F0: 0.5M characters / month | te hi ta kn ml bn mr gu en |
| `google` | Google Cloud TTS | API key | about 1M–4M characters / month | te hi ta kn ml bn mr gu en |
| `sarvam` | Sarvam AI (Bulbul) | API key | Free credits on sign-up | te hi ta kn ml bn mr gu en |
| `gemini` | Gemini TTS | AI Studio key | Small daily free quota | te hi ta kn ml bn mr gu en |
| `elevenlabs` | ElevenLabs | API key | 10k characters / month | en hi ta; all nine with `eleven_v3` (see below) |

For Telugu, the strongest free options are Azure (F0), Google and Sarvam.

**All languages on ElevenLabs.** The default model covers only English, Hindi and Tamil. `eleven_v3` speaks all nine
(Telugu, Hindi, Tamil, Kannada, Malayalam, Bengali, Marathi, Gujarati, English), and FreeTTS turns them all on when you pick it:

```powershell
$env:ELEVENLABS_MODEL = "eleven_v3"; npm start
```

Set `ELEVENLABS_LANGS` (e.g. `te,en`) only if you want fewer.

On the free plan the API only allows ElevenLabs' built-in voices, not Voice Library voices.

**One account per provider.** Add the key from your own account with each provider. Don't create extra accounts
to stack free tiers: most providers' terms forbid it, and they can close every linked account. More than one key
for a provider is only meant for cases like a team or work account you are allowed to use.

## Run it

Needs Node 20 or newer. [ffmpeg](https://ffmpeg.org) is optional; it adds the opus, aac and flac formats and
converts between mp3 and wav.

```powershell
npm install
npm start
```

The terminal prints the dashboard address (http://127.0.0.1:3002) and your unified key. The key is also stored in
`data/store.json`.

Settings (environment variables):

| Variable | Default | |
|---|---|---|
| `PORT` | `3002` | |
| `HOST` | `127.0.0.1` | Set `0.0.0.0` to reach it from other devices. |
| `FREETTS_DATA` | `data/store.json` | Keys, settings and usage. |
| `PROVIDER_TIMEOUT_MS` | `45000` | Time limit for each provider attempt. |
| `MAX_INPUT_CHARS` | `20000` | |
| `GEMINI_TTS_MODEL` | `gemini-2.5-flash-preview-tts` | |
| `SARVAM_TTS_MODEL` | `bulbul:v2` | `SARVAM_FEMALE_SPEAKER` and `SARVAM_MALE_SPEAKER` also apply. |
| `ELEVENLABS_MODEL` / `ELEVENLABS_LANGS` | `eleven_multilingual_v2` / `en,hi,ta` (all nine with `eleven_v3`) | |
| `FFMPEG_PATH` | `ffmpeg` | |

`data/store.json` holds your provider keys in plain text. Don't share it or commit it.

## Use it

```powershell
curl.exe http://127.0.0.1:3002/v1/audio/speech `
  -H "Authorization: Bearer YOUR_UNIFIED_KEY" `
  -H "Content-Type: application/json" `
  -d '{\"model\":\"auto\",\"voice\":\"te-male\",\"input\":\"నమస్కారం\"}' `
  --output out.mp3
```

With the official `openai` Python package:

```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:3002/v1", api_key="YOUR_UNIFIED_KEY")
with client.audio.speech.with_streaming_response.create(
        model="auto", voice="te-female", input="నమస్కారం! ఎలా ఉన్నారు?") as r:
    r.stream_to_file("out.mp3")
```

### Request fields

| Field | Values |
|---|---|
| `input` | The text. Long text is split at sentence ends and joined back into one file. |
| `model` | `auto` (also `tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) lets the router choose. A provider id such as `azure` or `sarvam` uses only that provider. |
| `voice` | `female` / `male` / `auto`, a language plus a gender (`te-female`, `hi-male`), an OpenAI name (`alloy`, `onyx`, …, mapped to a gender), or `provider:voice` to use one exact voice, e.g. `azure:te-IN-MohanNeural`. |
| `language` | Optional: `te`, `hi`, `ta`, `kn`, `ml`, `bn`, `mr`, `gu`, `en`. Without it, the language is read from the text. Devanagari text counts as Hindi; send `"language":"mr"` for Marathi. |
| `response_format` | `mp3` (default), `wav`, `opus`, `aac`, `flac`, `pcm` |
| `speed` | 0.25–4, default 1. Each provider clamps it to its own range. |

Response headers: `X-Routed-Via`, `X-Voice`, `X-Language`, `X-Audio-Format`, `X-Failover-Attempts`.

Other endpoints: `GET /v1/models`, `GET /v1/voices`. The dashboard uses `/api/providers`, `POST /api/keys`,
`DELETE /api/keys/:id` and `PUT /api/settings`. Every endpoint needs the unified key.

## How failover works

For each request, the router lists the enabled providers in your order and drops the ones that don't support the
language. It then tries each provider's keys in turn. It skips a key that is cooling down or would go over its
monthly character cap. After a failure, the key sits out for a while:

| Error | Cooldown |
|---|---|
| 401 / 403 (bad key) | 1 hour |
| 402 (no credits left) | 6 hours |
| 429 (rate limited) | 1 minute |
| 5xx, network error, timeout | 30 seconds |
| other 4xx | none (the request didn't suit that provider) |

Cooldowns are kept in memory, so restarting the server clears them.

## Develop

```powershell
npm test
npm run typecheck
npm run dev
```

Each provider is one file in `src/providers/` that follows the `Provider` interface in `src/types.ts`. To add one,
write the file and add it to `src/providers/index.ts`.

## Website

`site/` is the landing page, deployed to GitHub Pages by `.github/workflows/pages.yml`. FreeTTS itself runs on your own PC; the website is only an introduction.

## License

MIT, see [LICENSE](LICENSE).
