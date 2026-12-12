import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { hasFfmpeg } from './audio.ts';
import { PROVIDERS } from './providers/index.ts';
import { Router } from './router.ts';
import { Store } from './store.ts';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3002);
const DATA_FILE = process.env.FREETTS_DATA || fileURLToPath(new URL('../data/store.json', import.meta.url));

const store = new Store(DATA_FILE);
store.pruneProviders(PROVIDERS.map((p) => p.id));
const router = new Router(store, PROVIDERS);
const app = createApp(store, router);

app.listen(PORT, HOST, () => {
  const base = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(`FreeTTS running`);
  console.log(`  Dashboard:   ${base}`);
  console.log(`  API base:    ${base}/v1`);
  console.log(`  Unified key: ${store.data.unifiedKey}`);
  console.log(`  ffmpeg:      ${hasFfmpeg() ? 'found (all output formats available)' : 'not found (mp3/wav only)'}`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
    console.log('  Warning: listening beyond this computer. Anyone who has the unified key can use your provider quotas.');
  }
});
