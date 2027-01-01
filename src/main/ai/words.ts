import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Progress, Word } from '../../shared/types';
import { Cancelled, ffmpegBin } from '../engine/ffmpeg';
import { probe } from '../engine/probe';
import { ensureModel, modelPath, WORDS } from './models';

type Emit = (p: Omit<Progress, 'kind'>) => void;

const RATE = 16_000;
const WIN = 20 * RATE; // each listen is 20 s…
const HOP = 18 * RATE; // …and overlaps the next by 2 s, so no word is cut in half
const EDGE = 1; // seconds of overlap each side gives up

interface RawResult {
  tokens: string[];
  timestamps: number[];
  durations: number[];
}

/** Model output is word pieces (" bull", "sh", "it"); glue them into timed words. */
export function toWords(r: RawResult, offset: number): Word[] {
  const out: Word[] = [];
  r.tokens.forEach((t, i) => {
    const at = offset + r.timestamps[i];
    const end = at + (r.durations[i] ?? 0.08);
    const last = out[out.length - 1];
    if (!last || /^[ ▁]/.test(t)) out.push({ text: t.replace(/^[ ▁]/, ''), start: at, end });
    else {
      last.text += t;
      if (/[a-z0-9]/i.test(t)) last.end = end; // punctuation has no sound
    }
  });
  return out.filter((w) => /[a-z0-9]/i.test(w.text));
}

/** Adds a window's words, dropping ones the previous window already had. */
export function mergeWords(all: Word[], next: Word[]) {
  const tail = all.slice(-12);
  const key = (w: Word) => w.text.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const w of next) {
    if (!tail.some((t) => Math.abs(t.start - w.start) < 0.3 && key(t) === key(w))) all.push(w);
  }
}

const cacheFile = (input: string) => {
  const st = statSync(input);
  const key = createHash('sha1').update(`${input}|${st.size}|${st.mtimeMs}|words-v1`).digest('hex');
  const dir = join(app.getPath('userData'), 'transcripts');
  mkdirSync(dir, { recursive: true });
  return join(dir, `${key}.words.json`);
};

/**
 * Writes down every word in a video with the exact time it was said.
 * Unlike captions, this listens to everything (no voice detector), because
 * a yell over gunfire is just what a detector would skip. Runs on this
 * computer, in flat memory, and the result is saved for next time.
 */
export async function listenForWords(input: string, emit: Emit, signal?: AbortSignal): Promise<Word[]> {
  const cached = cacheFile(input);
  if (existsSync(cached)) {
    try {
      return JSON.parse(readFileSync(cached, 'utf8')) as Word[];
    } catch {
      /* re-run */
    }
  }
  const info = await probe(input);
  if (!info.hasAudio) return [];

  await ensureModel(WORDS, (r) => emit({ stage: 'Downloading the listening model (one time)', ratio: r }), signal);
  emit({ stage: 'Listening for bad words', ratio: 0 });

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const sherpa = require('sherpa-onnx-node') as any;
  const rec: any = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: modelPath(WORDS, 'encoder.int8.onnx'),
        decoder: modelPath(WORDS, 'decoder.int8.onnx'),
        joiner: modelPath(WORDS, 'joiner.int8.onnx'),
      },
      tokens: modelPath(WORDS, 'tokens.txt'),
      modelType: 'nemo_transducer',
      numThreads: Math.max(1, Math.min(6, cpus().length - 1)),
      provider: 'cpu',
      debug: 0,
    },
  });
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (signal?.aborted) throw new Cancelled();

  const words: Word[] = [];
  const decode = async (samples: Float32Array, at: number, last: boolean) => {
    let peak = 0;
    for (let i = 0; i < samples.length; i += 4) peak = Math.max(peak, Math.abs(samples[i]));
    if (peak < 0.003 || samples.length < RATE / 4) return; // silence
    const stream = rec.createStream();
    stream.acceptWaveform({ samples, sampleRate: RATE });
    await rec.decodeAsync(stream);
    const from = at === 0 ? -1 : at / RATE + EDGE - 0.15;
    const to = last ? Infinity : (at + samples.length) / RATE - EDGE + 0.15;
    mergeWords(words, toWords(rec.getResult(stream), at / RATE).filter((w) => w.start >= from && w.start < to));
  };

  const child = spawn(
    ffmpegBin(),
    // first_pts=0 + async keep the sound lined up with the picture's clock.
    ['-hide_banner', '-nostdin', '-v', 'error', '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-af', `aresample=${RATE}:async=1:first_pts=0`, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
    { windowsHide: true },
  );
  const onAbort = () => child.kill('SIGKILL');
  signal?.addEventListener('abort', onAbort, { once: true });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr = (stderr + c).slice(-4000)));
  const exited = new Promise<number | null>((res) => child.on('close', res));

  const win = new Float32Array(WIN);
  const bytes = Buffer.from(win.buffer);
  let have = 0; // bytes in the window
  let at = 0; // sample where the window starts
  const total = Math.max(1, info.duration * RATE);
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      let off = 0;
      while (off < chunk.length) {
        if (signal?.aborted) throw new Cancelled();
        const n = Math.min(chunk.length - off, bytes.length - have);
        chunk.copy(bytes, have, off, off + n);
        have += n;
        off += n;
        if (have === bytes.length) {
          await decode(win.slice(), at, false);
          win.copyWithin(0, HOP);
          have = (WIN - HOP) * 4;
          at += HOP;
          emit({ stage: 'Listening for bad words', ratio: Math.min(0.99, at / total) });
        }
      }
    }
    await decode(win.slice(0, Math.floor(have / 4)), at, true);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    child.kill('SIGKILL');
  }
  const code = await exited;
  if (signal?.aborted) throw new Cancelled();
  // Never save a half-finished listen: the rest of the video would look clean.
  if (code !== 0) throw new Error(stderr.trim().split('\n').pop() || 'Could not read the audio.');

  try {
    writeFileSync(cached, JSON.stringify(words));
  } catch {
    /* cache is best-effort */
  }
  return words;
}
