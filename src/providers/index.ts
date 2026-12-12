import type { Provider } from '../types.ts';
import { azure } from './azure.ts';
import { elevenlabs } from './elevenlabs.ts';
import { gemini } from './gemini.ts';
import { google } from './google.ts';
import { sarvam } from './sarvam.ts';

/** Every provider, in the default failover order. */
export const PROVIDERS: Provider[] = [azure, google, sarvam, gemini, elevenlabs];
