import { runFfmpeg } from './ffmpeg';

export interface Silence {
  start: number;
  end: number;
}

/** Finds quiet gaps by decoding only the audio track. */
export async function findSilences(
  input: string,
  duration: number,
  o: { signal?: AbortSignal; onProgress?: (r: number) => void; noiseDb?: number; minGap?: number } = {},
): Promise<Silence[]> {
  const noise = o.noiseDb ?? -35;
  const minGap = o.minGap ?? 0.35;
  const out: Silence[] = [];
  let open: number | null = null;

  await runFfmpeg(
    ['-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', `silencedetect=n=${noise}dB:d=${minGap}`, '-f', 'null', '-'],
    {
      signal: o.signal,
      total: duration,
      onProgress: o.onProgress,
      onStderrLine: (line) => {
        const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
        if (s) open = Math.max(0, Number(s[1]));
        const e = /silence_end:\s*([\d.]+)/.exec(line);
        if (e && open !== null) {
          out.push({ start: open, end: Number(e[1]) });
          open = null;
        }
      },
    },
  );
  if (open !== null) out.push({ start: open, end: duration });
  return out;
}

/**
 * Moves each target cut to the middle of the closest quiet gap within
 * ±window seconds. Keeps cuts in order and at least `minPart` apart.
 */
export function snapToSilence(targets: number[], silences: Silence[], window: number, minPart: number): number[] {
  const result: number[] = [];
  let prev = 0;
  for (const t of targets) {
    let best = t;
    let bestCost = Infinity;
    for (const s of silences) {
      const mid = (s.start + s.end) / 2;
      const off = Math.abs(mid - t);
      if (off > window) continue;
      if (mid - prev < minPart) continue;
      // Prefer close gaps, nudge toward longer (cleaner) gaps.
      const cost = off - Math.min(s.end - s.start, 3) * 5;
      if (cost < bestCost) {
        bestCost = cost;
        best = mid;
      }
    }
    if (best - prev < minPart) best = t;
    result.push(best);
    prev = best;
  }
  return result;
}

export function equalCuts(duration: number, parts: number): number[] {
  return Array.from({ length: parts - 1 }, (_, i) => (duration / parts) * (i + 1));
}
