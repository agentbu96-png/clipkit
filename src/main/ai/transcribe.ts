import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Progress, Segment } from '../../shared/types';
import { Cancelled, ffmpegBin } from '../engine/ffmpeg';
import { probe } from '../engine/probe';
import { cleanSegments } from './captions';
import { CAPTIONS, ensureModel, modelPath } from './models';

type Emit = (p: Omit<Progress, 'kind'>) => void;

const RATE = 16_000;
const WINDOW = 512; // samples per voice-detector step

/* eslint-disable @typescript-eslint/no-explicit-any */
let recognizer: any;
const sherpa = () => require('sherpa-onnx-node') as any;

async function getRecognizer() {
  if (recognizer) return recognizer;
  const threads = Math.max(1, Math.min(4, cpus().length - 1));
  recognizer = await sherpa().OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: modelPath(CAPTIONS, 'base.en-encoder.int8.onnx'),
        decoder: modelPath(CAPTIONS, 'base.en-decoder.int8.onnx'),
        language: 'en',
        task: 'transcribe',
        tailPaddings: -1,
      },
      tokens: modelPath(CAPTIONS, 'base.en-tokens.txt'),
      numThreads: threads,
      provider: 'cpu',
      debug: 0,
    },
  });
  return recognizer;
}

function newVad() {
  return new (sherpa().Vad)(
    {
      sileroVad: {
        model: modelPath(CAPTIONS, 'silero_vad.onnx'),
        threshold: 0.5,
        minSpeechDuration: 0.25,
        minSilenceDuration: 0.4,
        maxSpeechDuration: 15, // Whisper reads up to 30s; shorter = tighter caption timing
        windowSize: WINDOW,
      },
      sampleRate: RATE,
      debug: false,
      numThreads: 1,
    },
    60,
  );
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const cacheFile = (input: string) => {
  const st = statSync(input);
  const key = createHash('sha1').update(`${input}|${st.size}|${st.mtimeMs}|v1`).digest('hex');
  const dir = join(app.getPath('userData'), 'transcripts');
  mkdirSync(dir, { recursive: true });
  return join(dir, `${key}.json`);
};

/**
 * Turns the spoken words in a video into timed text, on this computer.
 * Audio is streamed out of ffmpeg at 16 kHz, a voice detector finds the
 * talking, and Whisper writes each stretch down. Results are cached, so
 * a second run on the same file is instant.
 */
export async function transcribe(input: string, emit: Emit, signal?: AbortSignal): Promise<Segment[]> {
  const cached = cacheFile(input);
  if (existsSync(cached)) {
    try {
      return JSON.parse(readFileSync(cached, 'utf8')) as Segment[];
    } catch {
      /* re-run */
    }
  }

  const info = await probe(input);
  if (!info.hasAudio) return [];

  await ensureModel(CAPTIONS, (r) => emit({ stage: 'Downloading the captions model (one time)', ratio: r }), signal);
  emit({ stage: 'Listening to the video', ratio: 0 });
  const rec = await getRecognizer();
  const vad = newVad();
  const segs: Segment[] = [];

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const drain = async () => {
    while (!vad.isEmpty()) {
      const seg: any = vad.front();
      vad.pop();
      if (signal?.aborted) throw new Cancelled();
      const stream = rec.createStream();
      stream.acceptWaveform({ samples: seg.samples, sampleRate: RATE });
      await rec.decodeAsync(stream);
      const text: string = rec.getResult(stream).text ?? '';
      const start = seg.start / RATE;
      segs.push({ start, end: start + seg.samples.length / RATE, text });
    }
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const child = spawn(
    ffmpegBin(),
    ['-hide_banner', '-nostdin', '-v', 'error', '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
    { windowsHide: true },
  );
  const onAbort = () => child.kill('SIGKILL');
  signal?.addEventListener('abort', onAbort, { once: true });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr = (stderr + c).slice(-4000)));
  const exited = new Promise<number | null>((res) => child.on('close', res));

  const totalSamples = Math.max(1, info.duration * RATE);
  let fed = 0;
  let carry = Buffer.alloc(0);
  try {
    // Awaiting inside the loop pauses ffmpeg while Whisper catches up,
    // so memory stays flat even on a 3-hour video.
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      if (signal?.aborted) throw new Cancelled();
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const usable = buf.length - (buf.length % (4 * WINDOW));
      carry = Buffer.from(buf.subarray(usable));
      const f32 = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + usable));
      for (let i = 0; i < f32.length; i += WINDOW) {
        vad.acceptWaveform(f32.subarray(i, i + WINDOW));
        if (!vad.isEmpty()) await drain();
      }
      fed += f32.length;
      emit({ stage: 'Listening to the video', ratio: Math.min(0.99, fed / totalSamples) });
    }
    vad.flush();
    await drain();
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  const code = await exited;
  if (signal?.aborted) throw new Cancelled();
  if (code !== 0 && !segs.length) throw new Error(stderr.trim().split('\n').pop() || 'Could not read the audio.');

  const clean = cleanSegments(segs);
  try {
    writeFileSync(cached, JSON.stringify(clean));
  } catch {
    /* cache is best-effort */
  }
  return clean;
}
