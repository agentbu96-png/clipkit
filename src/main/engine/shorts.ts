import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { maskText } from '../ai/badwords';
import { getSettings } from '../store';
import { SHORTS, slice, toAss, toCues } from '../ai/captions';
import { transcribe } from '../ai/transcribe';
import type { Segment } from '../../shared/types';
import type { Progress, ShortFile, ShortsOptions, ShortsResult, ShortStyle } from '../../shared/types';
import { runFfmpeg } from './ffmpeg';
import { probe } from './probe';
import { uniqueFolder } from './split';

/** Loudness per second (dB, energy-averaged) from the audio track. */
export async function loudnessCurve(
  input: string,
  duration: number,
  o: { signal?: AbortSignal; onProgress?: (r: number) => void } = {},
): Promise<number[]> {
  const secs = Math.ceil(duration);
  const energy = new Float64Array(secs);
  const count = new Uint16Array(secs);
  const re = /t:\s*([\d.]+)\s+TARGET:\S+\s+LUFS\s+M:\s*(-?[\d.]+)/;

  await runFfmpeg(['-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', 'ebur128', '-f', 'null', '-'], {
    signal: o.signal,
    total: duration,
    onProgress: o.onProgress,
    onStderrLine: (line) => {
      const m = re.exec(line);
      if (!m) return;
      const sec = Math.min(secs - 1, Math.floor(Number(m[1])));
      energy[sec] += Math.pow(10, Number(m[2]) / 10);
      count[sec]++;
    },
  });

  return Array.from(energy, (e, i) => (count[i] ? 10 * Math.log10(e / count[i] + 1e-12) : -70));
}

export interface Moment {
  start: number;
  score: number;
}

/**
 * Picks the `count` best non-overlapping windows of `length` seconds.
 * A window scores high when it is loud overall AND has a sharp spike
 * (a reaction, a kill, a big play) — not just steady talking.
 */
export function pickMoments(curve: number[], length: number, count: number): Moment[] {
  const n = curve.length;
  const L = Math.max(1, Math.round(length));
  if (n <= L) return [{ start: 0, score: 1 }];

  // Ignore silence floor and the first/last few seconds (intros, outros).
  const db = curve.map((v) => Math.max(v, -60));
  const skipHead = n > 300 ? 10 : 0;
  const skipTail = n > 300 ? 5 : 0;

  // 3s smoothed curve for spike detection.
  const smooth = db.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - 1); k <= Math.min(n - 1, i + 1); k++) {
      s += db[k];
      c++;
    }
    return s / c;
  });

  // Prefix sums of energy for O(1) window mean.
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + Math.pow(10, db[i] / 10);
  const sorted = [...db].sort((a, b) => a - b);
  const median = sorted[Math.floor(n / 2)];

  const candidates: Moment[] = [];
  for (let s = skipHead; s + L <= n - skipTail; s++) {
    const mean = 10 * Math.log10((pre[s + L] - pre[s]) / L + 1e-12);
    // Spike should land in the back half, so the clip has a build-up.
    let peak = -60;
    for (let k = s + Math.floor(L * 0.35); k < s + L; k++) peak = Math.max(peak, smooth[k]);
    candidates.push({ start: s, score: 0.55 * (mean - median) + 0.45 * (peak - median) });
  }
  if (!candidates.length) return [{ start: 0, score: 1 }];

  candidates.sort((a, b) => b.score - a.score);
  const picked: Moment[] = [];
  for (const c of candidates) {
    if (picked.every((p) => Math.abs(p.start - c.start) >= L)) picked.push(c);
    if (picked.length >= count) break;
  }

  const top = picked[0]?.score ?? 1;
  const low = Math.min(0, ...picked.map((p) => p.score));
  return picked.map((p) => ({ start: p.start, score: top === low ? 1 : (p.score - low) / (top - low) }));
}

export function shortFilter(style: ShortStyle, portrait: boolean): string {
  if (style === 'crop') {
    return "crop=w='min(iw,ih*9/16)':h='min(ih,iw*16/9)',scale=1080:1920,setsar=1";
  }
  const fg = portrait ? 'scale=1080:1920:force_original_aspect_ratio=decrease' : 'scale=1080:-2';
  return [
    'split[a][b]',
    '[a]scale=540:960:force_original_aspect_ratio=increase,crop=540:960,boxblur=18:2,eq=brightness=-0.06,scale=1080:1920[bg]',
    `[b]${fg}[fg]`,
    '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1',
  ].join(';');
}

export async function makeShorts(
  o: ShortsOptions,
  emit: (p: Omit<Progress, 'kind'>) => void,
  signal?: AbortSignal,
): Promise<ShortsResult> {
  emit({ stage: 'Reading video', ratio: -1 });
  const info = await probe(o.input);
  const length = Math.min(Math.max(5, o.length), 180, info.duration);
  const count = Math.max(1, Math.min(o.count, Math.floor(info.duration / length)));

  let moments: Moment[];
  if (info.hasAudio) {
    emit({ stage: 'Listening for hype moments', ratio: 0 });
    const curve = await loudnessCurve(o.input, info.duration, {
      signal,
      onProgress: (r) => emit({ stage: 'Listening for hype moments', ratio: r * 0.35 }),
    });
    moments = pickMoments(curve, length, count);
  } else {
    moments = Array.from({ length: count }, (_, i) => ({
      start: ((info.duration - length) * (i + 1)) / (count + 1),
      score: 1,
    }));
  }

  // Optional burned-in captions: listen once, then cut the words per Short.
  let words: Segment[] | null = null;
  let capDir: string | null = null;
  if (o.captions && info.hasAudio) {
    words = await transcribe(o.input, (p) => emit({ ...p, ratio: p.ratio < 0 ? -1 : 0.35 + p.ratio * 0.25 }), signal);
    if (o.mask) {
      const rules = getSettings().bleepRules;
      words = words.map((w) => ({ ...w, text: maskText(w.text, rules) }));
    }
    capDir = mkdtempSync(join(tmpdir(), 'clipkit-caps-'));
    mkdirSync(join(capDir, 'fonts'));
    const font = captionFont();
    if (font) copyFileSync(font, join(capDir, 'fonts', 'caption.otf'));
  }

  const { name: base } = parse(info.name);
  const folder = uniqueFolder(join(info.dir, `${base} - Shorts`));
  mkdirSync(folder, { recursive: true });

  const portrait = info.height > info.width;
  const filter = shortFilter(o.style, portrait);
  const shorts: ShortFile[] = [];
  const startAt = info.hasAudio ? (words ? 0.6 : 0.35) : 0;
  const per = (1 - startAt) / moments.length;

  for (let i = 0; i < moments.length; i++) {
    const m = moments[i];
    const name = `${base} Short${i + 1}.mp4`;
    const out = join(folder, name);
    const stage = `Making Short ${i + 1} of ${moments.length}`;
    emit({ stage, ratio: startAt + per * i });
    let vf = filter;
    if (words && capDir) {
      const cues = toCues(slice(words, m.start, m.start + length), SHORTS);
      if (cues.length) {
        writeFileSync(join(capDir, `s${i}.ass`), toAss(cues), 'utf8');
        vf = `${filter},ass=s${i}.ass:fontsdir=fonts`;
      }
    }
    await runFfmpeg(
      [
        '-ss', m.start.toFixed(2), '-i', o.input, '-t', length.toFixed(2),
        '-filter_complex', `[0:v:0]${vf}[v]`,
        '-map', '[v]', '-map', '0:a:0?',
        '-fpsmax', '60',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
        '-movflags', '+faststart', '-y', out,
      ],
      { signal, total: length, cwd: capDir ?? undefined, onProgress: (r) => emit({ stage, ratio: startAt + per * (i + r) }) },
    );
    shorts.push({ index: i + 1, path: out, name, start: m.start, duration: length, score: m.score });
  }

  if (capDir) rmSync(capDir, { recursive: true, force: true });
  return { folder, shorts };
}

/** Bold caption font shipped with the app (falls back to the system's). */
function captionFont(): string | null {
  const candidates = [
    process.env.CLIPKIT_FONT,
    join(process.resourcesPath ?? '', 'fonts', 'InterDisplay-Black.otf'),
    join(__dirname, '..', '..', 'build', 'fonts', 'InterDisplay-Black.otf'),
    join(process.cwd(), 'build', 'fonts', 'InterDisplay-Black.otf'),
  ];
  return candidates.find((c): c is string => !!c && existsSync(c)) ?? null;
}
