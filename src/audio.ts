import { spawn, spawnSync } from 'node:child_process';
import type { NativeFormat, OutputFormat, SpeakResult } from './types.ts';

export const CONTENT_TYPES: Record<OutputFormat, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  pcm: 'audio/pcm',
};

/** Wrap raw 16-bit mono PCM in a WAV header. */
export function pcmToWav(pcm: Buffer, sampleRate: number, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  data: Buffer;
}

/** Read a PCM WAV file's format and its sample data, walking the chunks. */
export function parseWav(buf: Buffer): WavInfo {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let off = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      // Streamed WAVs sometimes leave the size as 0 or 0xFFFFFFFF.
      if (size === 0 || body + size > buf.length) size = buf.length - body;
      return { sampleRate, channels, bitsPerSample, data: buf.subarray(body, body + size) };
    }
    off = body + size + (size % 2);
  }
  throw new Error('WAV file has no data chunk');
}

/** Join audio pieces of the same format into one. MP3 frames can simply be concatenated. */
export function joinAudio(parts: SpeakResult[]): SpeakResult {
  if (parts.length === 1) return parts[0];
  const { format, voice, sampleRate } = parts[0];
  if (format === 'wav') {
    const infos = parts.map((p) => parseWav(p.audio));
    const pcm = Buffer.concat(infos.map((i) => i.data));
    return { format, voice, audio: pcmToWav(pcm, infos[0].sampleRate, infos[0].channels, infos[0].bitsPerSample) };
  }
  return { format, voice, sampleRate, audio: Buffer.concat(parts.map((p) => p.audio)) };
}

let ffmpegChecked: boolean | undefined;
export function hasFfmpeg(): boolean {
  if (ffmpegChecked === undefined) {
    const r = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' });
    ffmpegChecked = r.status === 0;
  }
  return ffmpegChecked;
}

const FFMPEG_OUT: Record<OutputFormat, string[]> = {
  mp3: ['-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3'],
  wav: ['-c:a', 'pcm_s16le', '-f', 'wav'],
  opus: ['-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg'],
  aac: ['-c:a', 'aac', '-b:a', '128k', '-f', 'adts'],
  flac: ['-c:a', 'flac', '-f', 'flac'],
  pcm: ['-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1', '-f', 's16le'],
};

function ffmpegConvert(input: Buffer, inFormat: NativeFormat, sampleRate: number | undefined, out: OutputFormat): Promise<Buffer> {
  const inArgs = inFormat === 'pcm' ? ['-f', 's16le', '-ar', String(sampleRate ?? 24000), '-ac', '1'] : ['-f', inFormat];
  const args = ['-hide_banner', '-loglevel', 'error', ...inArgs, '-i', 'pipe:0', ...FFMPEG_OUT[out], 'pipe:1'];
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args);
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c: Buffer) => (err += c.toString()));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg failed: ${err.trim()}`))));
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

/**
 * Turn a provider's audio into the format the client asked for.
 * Cheap cases are done in code; everything else goes through ffmpeg when it is installed.
 * Without ffmpeg the provider's own format is returned, and the response header says which.
 */
export async function toFormat(res: SpeakResult, want: OutputFormat): Promise<{ audio: Buffer; format: OutputFormat }> {
  if (res.format === want) return { audio: res.audio, format: want };
  if (res.format === 'pcm' && want === 'wav') return { audio: pcmToWav(res.audio, res.sampleRate ?? 24000), format: 'wav' };
  if (hasFfmpeg()) return { audio: await ffmpegConvert(res.audio, res.format, res.sampleRate, want), format: want };
  if (res.format === 'pcm') return { audio: pcmToWav(res.audio, res.sampleRate ?? 24000), format: 'wav' };
  return { audio: res.audio, format: res.format };
}
