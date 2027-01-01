import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, parse } from 'node:path';
import type { BleepSound, BleepSpan, Progress, VideoInfo } from '../../shared/types';
import { Cancelled, ffmpegBin, runFfmpeg, runFfprobe } from './ffmpeg';
import { probe } from './probe';
import { freeBytes } from './split';

type Emit = (p: Omit<Progress, 'kind'>) => void;

const FADE = 0.008; // seconds; stops clicks at the edges
const TONE = 1000; // Hz, the classic TV beep
const LEVEL = 0.16;

/** Sorts spans and joins ones that touch, so each sample belongs to at most one. */
export function joinSpans(spans: BleepSpan[]): BleepSpan[] {
  const out: BleepSpan[] = [];
  for (const s of [...spans].filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + 0.03) last.end = Math.max(last.end, s.end);
    else out.push({ start: Math.max(0, s.start), end: s.end });
  }
  return out;
}

/** Edits interleaved audio in place, chunk after chunk. */
export function makeBleeper(spans: BleepSpan[], rate: number, channels: number, sound: BleepSound) {
  const list = joinSpans(spans).map((s) => ({ a: Math.round(s.start * rate), b: Math.round(s.end * rate) }));
  const fade = Math.max(1, Math.round(FADE * rate));
  let pos = 0;
  let k = 0;
  return (buf: Float32Array) => {
    const frames = buf.length / channels;
    const end = pos + frames;
    while (k < list.length && list[k].a < end) {
      const { a, b } = list[k];
      for (let f = Math.max(a, pos); f < Math.min(b, end); f++) {
        const wet = Math.min(1, (f - a) / fade, (b - f) / fade);
        const beep = sound === 'beep' ? LEVEL * wet * Math.sin((2 * Math.PI * TONE * f) / rate) : 0;
        const i = (f - pos) * channels;
        for (let c = 0; c < channels; c++) buf[i + c] = buf[i + c] * (1 - wet) + beep;
      }
      if (b > end) break; // finishes in the next chunk
      k++;
    }
    pos = end;
  };
}

interface Track {
  channels: number;
  rate: number;
}

async function audioTracks(input: string): Promise<Track[]> {
  const raw = await runFfprobe(['-print_format', 'json', '-select_streams', 'a', '-show_entries', 'stream=channels,sample_rate', input]);
  const j = JSON.parse(raw) as { streams?: Array<{ channels?: number; sample_rate?: string }> };
  return (j.streams ?? []).map((s) => ({ channels: s.channels || 2, rate: Number(s.sample_rate) || 48_000 }));
}

/** ffmpeg (decode) → beeps → ffmpeg (encode), streamed so an 8-hour video uses no extra memory. */
async function bleepTrack(
  input: string, index: number, t: Track, out: string, opus: boolean,
  spans: BleepSpan[], sound: BleepSound, duration: number, onProgress: (r: number) => void, signal?: AbortSignal,
) {
  const rate = opus ? 48_000 : t.rate;
  const pcm = ['-f', 'f32le', '-ar', String(rate), '-ac', String(t.channels)];
  const dec = spawn(ffmpegBin(), ['-hide_banner', '-nostdin', '-v', 'error', '-i', input, '-map', `0:a:${index}`, '-vn', '-sn', '-dn',
    '-af', `aresample=${rate}:async=1:first_pts=0`, ...pcm, 'pipe:1'], { windowsHide: true });
  const enc = spawn(ffmpegBin(), ['-hide_banner', '-v', 'error', ...pcm, '-i', 'pipe:0',
    '-c:a', opus ? 'libopus' : 'aac', '-b:a', `${Math.max(192, 96 * t.channels)}k`, '-y', out], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });

  let err = '';
  for (const c of [dec, enc]) c.stderr!.setEncoding('utf8').on('data', (s: string) => (err = (err + s).slice(-4000)));
  const closed = (c: typeof dec | typeof enc) =>
    new Promise<number | null>((res) => c.on('error', (e) => ((err += e.message), res(-1))).on('close', res));
  const decDone = closed(dec);
  const encDone = closed(enc);
  enc.stdin!.on('error', () => undefined); // reported through its exit code
  const kill = () => {
    dec.kill('SIGKILL');
    enc.kill('SIGKILL');
  };
  signal?.addEventListener('abort', kill, { once: true });

  const edit = makeBleeper(spans, rate, t.channels, sound);
  const frame = 4 * t.channels;
  const total = Math.max(1, duration * rate * frame);
  let carry = Buffer.alloc(0);
  let done = 0;
  try {
    for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
      if (signal?.aborted) throw new Cancelled();
      const whole = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const usable = whole.length - (whole.length % frame);
      carry = Buffer.from(whole.subarray(usable));
      if (!usable) continue;
      const f32 = new Float32Array(whole.buffer.slice(whole.byteOffset, whole.byteOffset + usable) as ArrayBuffer);
      edit(f32);
      if (!enc.stdin!.write(Buffer.from(f32.buffer))) {
        await Promise.race([new Promise((res) => enc.stdin!.once('drain', res)), encDone]);
      }
      if (enc.exitCode !== null) break;
      done += usable;
      onProgress(Math.min(1, done / total));
    }
    enc.stdin!.end();
    const codes = [await encDone, await decDone];
    if (signal?.aborted) throw new Cancelled();
    if (codes.some((c) => c !== 0)) throw new Error(err.trim().split('\n').pop() || 'Could not change the sound.');
  } finally {
    signal?.removeEventListener('abort', kill);
    kill();
  }
}

/**
 * Makes a copy of the video with the chosen moments beeped. The picture is
 * copied as-is (no quality loss); only the sound is rebuilt. Every audio
 * track gets the beeps, so a cuss can't slip out on a separate mic track.
 */
export async function bleepVideo(
  input: string, spans: BleepSpan[], sound: BleepSound, emit: Emit, signal?: AbortSignal,
): Promise<VideoInfo> {
  if (!spans.length) throw new Error('Pick at least one word to beep.');
  emit({ stage: 'Reading video', ratio: -1 });
  const info = await probe(input);
  const tracks = await audioTracks(input);
  if (!tracks.length) throw new Error('This video has no sound.');

  const need = info.size * 1.05;
  const free = freeBytes(info.dir);
  if (free < need) {
    throw new Error(`Not enough space. Needs ${(need / 1e9).toFixed(1)} GB free, you have ${(free / 1e9).toFixed(1)} GB.`);
  }

  const { name } = parse(info.name);
  let ext = extname(info.name).toLowerCase() || '.mp4';
  const webm = ext === '.webm';
  if (ext === '.avi') ext = '.mkv'; // .avi can't hold modern sound reliably
  const out = uniquePath(join(info.dir, `${name} (Clean)`), ext);
  const tmp = mkdtempSync(join(tmpdir(), 'clipkit-bleep-'));
  let ok = false;
  try {
    const SOUND = 0.6;
    const files: string[] = [];
    for (let i = 0; i < tracks.length; i++) {
      const f = join(tmp, `a${i}.mka`);
      const stage = 'Adding the beeps';
      await bleepTrack(input, i, tracks[i], f, webm, spans, sound, info.duration,
        (r) => emit({ stage, ratio: (SOUND * (i + r)) / tracks.length }), signal);
      files.push(f);
    }
    await runFfmpeg(
      ['-i', input, ...files.flatMap((f) => ['-i', f]),
        '-map', '0:v:0', ...files.flatMap((_, i) => ['-map', `${i + 1}:a:0`]),
        '-c', 'copy', '-sn', '-dn', '-map_metadata', '0', '-max_interleave_delta', '0', '-y', out],
      { signal, total: info.duration, onProgress: (r) => emit({ stage: 'Saving the clean video', ratio: SOUND + r * (1 - SOUND) }) },
    );
    const result = await probe(out);
    ok = true;
    return result;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    if (!ok) rmSync(out, { force: true });
  }
}

/** Free file name: "x (Clean).mp4", then "x (Clean) (2).mp4"… */
function uniquePath(base: string, ext: string): string {
  for (let i = 1; ; i++) {
    const p = i === 1 ? base + ext : `${base} (${i})${ext}`;
    if (!existsSync(p)) return p;
  }
}

/** A few seconds of the original sound around one word, ready for an <audio> tag. */
export async function soundBite(input: string, span: BleepSpan): Promise<string> {
  const from = Math.max(0, span.start - 1.2);
  return new Promise((resolve, reject) => {
    const c = spawn(ffmpegBin(), ['-hide_banner', '-nostdin', '-v', 'error', '-ss', from.toFixed(2), '-t', (span.end - from + 1).toFixed(2),
      '-i', input, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], { windowsHide: true });
    const parts: Buffer[] = [];
    c.stdout.on('data', (b: Buffer) => parts.push(b));
    c.on('error', reject);
    c.on('close', (code) => {
      if (code !== 0) return reject(new Error('Could not play that moment.'));
      resolve(`data:audio/wav;base64,${wav(Buffer.concat(parts), 24_000).toString('base64')}`);
    });
  });
}

function wav(pcm: Buffer, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
