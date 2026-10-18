import { existsSync, mkdirSync, readdirSync, statfsSync, statSync } from 'node:fs';
import { extname, join, parse } from 'node:path';
import type { PartFile, Progress, SplitOptions, SplitResult } from '../../shared/types';
import { runFfmpeg } from './ffmpeg';
import { probe } from './probe';
import { equalCuts, findSilences, snapToSilence } from './smart';

export function uniqueFolder(base: string): string {
  if (!existsSync(base)) return base;
  for (let i = 2; ; i++) {
    const p = `${base} (${i})`;
    if (!existsSync(p)) return p;
  }
}

export function freeBytes(dir: string): number {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity;
  }
}

/** ffmpeg's segment pattern treats % as a format char. */
const escapePct = (s: string) => s.replace(/%/g, '%%');

export async function split(
  o: SplitOptions,
  emit: (p: Omit<Progress, 'kind'>) => void,
  signal?: AbortSignal,
): Promise<SplitResult> {
  const parts = Math.floor(o.parts);
  if (!(parts >= 2 && parts <= 500)) throw new Error('Pick between 2 and 500 parts.');

  emit({ stage: 'Reading video', ratio: -1 });
  const info = await probe(o.input);
  if (info.duration / parts < 1) throw new Error('That many parts would make each one shorter than a second.');

  const need = info.size * 1.02;
  const free = freeBytes(info.dir);
  if (free < need) {
    throw new Error(`Not enough space. Needs ${(need / 1e9).toFixed(1)} GB free, you have ${(free / 1e9).toFixed(1)} GB.`);
  }

  let cuts = equalCuts(info.duration, parts);

  if (o.smart && info.hasAudio) {
    emit({ stage: 'Finding quiet moments', ratio: 0 });
    const silences = await findSilences(o.input, info.duration, {
      signal,
      onProgress: (r) => emit({ stage: 'Finding quiet moments', ratio: r * 0.5 }),
    });
    const avg = info.duration / parts;
    cuts = snapToSilence(cuts, silences, Math.min(o.smartWindow, avg * 0.25), avg * 0.5);
  }

  const { name: base } = parse(info.name);
  const ext = extname(info.name) || '.mp4';
  const folder = uniqueFolder(join(info.dir, `${base} - ${parts} Parts`));
  mkdirSync(folder, { recursive: true });

  const offset = o.smart && info.hasAudio ? 0.5 : 0;
  const scale = 1 - offset;
  const isMp4 = /^\.(mp4|m4v|mov)$/i.test(ext);

  emit({ stage: 'Cutting', ratio: offset });
  await runFfmpeg(
    [
      '-i', o.input,
      '-map', '0:v:0', '-map', '0:a?',
      '-c', 'copy', '-sn', '-dn', '-ignore_unknown',
      '-f', 'segment',
      '-segment_times', cuts.map((c) => c.toFixed(3)).join(','),
      '-reset_timestamps', '1',
      '-segment_start_number', '1',
      ...(isMp4 ? ['-segment_format_options', 'movflags=+faststart'] : []),
      '-y', escapePct(join(folder, base)) + ` Pt%d${ext}`,
    ],
    {
      signal,
      total: info.duration,
      onProgress: (r) => emit({ stage: 'Cutting', ratio: offset + r * scale }),
    },
  );

  emit({ stage: 'Checking parts', ratio: 1 });
  const files = readdirSync(folder)
    .map((f) => ({ f, m: /Pt(\d+)\.[^.]+$/.exec(f) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m![1]) - Number(b.m![1]));

  const out: PartFile[] = [];
  for (const { f, m } of files) {
    const p = join(folder, f);
    const pi = await probe(p).catch(() => null);
    out.push({ index: Number(m![1]), path: p, name: f, duration: pi?.duration ?? 0, size: statSync(p).size });
  }
  return { folder, parts: out };
}
