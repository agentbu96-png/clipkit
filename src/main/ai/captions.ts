// Pure caption helpers (no Electron): transcript → timed cues → .srt / .ass.
import type { Segment } from '../../shared/types';

export interface Cue {
  start: number;
  end: number;
  lines: string[];
}

export interface CueOptions {
  maxChars: number; // per line
  maxLines: number;
  maxDur: number; // seconds per cue
  minDur: number;
}

export const LONG_FORM: CueOptions = { maxChars: 42, maxLines: 2, maxDur: 6, minDur: 1 };
export const SHORTS: CueOptions = { maxChars: 16, maxLines: 2, maxDur: 2.2, minDur: 0.5 };

/** Speech models sometimes write sound effects or filler for non-speech. */
const NOISE = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+|[♪♫]/g;

export function cleanText(t: string): string {
  return t
    .replace(NOISE, ' ')
    .replace(/(^|\s)[-–—]\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Drop empty / noise-only segments and tidy text. */
export function cleanSegments(segs: Segment[]): Segment[] {
  return segs
    .map((s) => ({ ...s, text: cleanText(s.text) }))
    .filter((s) => s.text.length > 0 && /[a-z0-9]/i.test(s.text) && s.end > s.start);
}

/** Segments that fall inside [from, to), shifted so `from` becomes 0. */
export function slice(segs: Segment[], from: number, to: number): Segment[] {
  return segs
    .filter((s) => s.end > from && s.start < to)
    .map((s) => ({ start: Math.max(0, s.start - from), end: Math.min(to, s.end) - from, text: s.text }));
}

/** Word-wrap into lines no longer than `max` (a single long word gets its own line). */
export function wrap(words: string[], max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= max) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Breaks each segment into readable cues. Speech models give one time span
 * per sentence group, not per word, so time is shared out by character count.
 */
export function toCues(segs: Segment[], o: CueOptions): Cue[] {
  const cues: Cue[] = [];
  for (const s of segs) {
    const words = s.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const lines = wrap(words, o.maxChars);
    const groups: string[][] = [];
    for (let i = 0; i < lines.length; i += o.maxLines) groups.push(lines.slice(i, i + o.maxLines));

    const dur = s.end - s.start;
    const weight = groups.map((g) => g.join(' ').length + 4);
    const total = weight.reduce((a, b) => a + b, 0);
    let t = s.start;
    groups.forEach((g, i) => {
      const share = (dur * weight[i]) / total;
      let start = t;
      const end = i === groups.length - 1 ? s.end : t + share;
      t = end;
      // Long quiet-then-talk spans: hold the text near where speech ends.
      if (end - start > o.maxDur) start = end - o.maxDur;
      cues.push({ start, end: Math.max(end, start + o.minDur), lines: g });
    });
  }
  // No overlaps: trim each cue to end before the next begins.
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i].end > cues[i + 1].start) cues[i].end = Math.max(cues[i].start + 0.2, cues[i + 1].start - 0.02);
  }
  return cues;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.lines.join('\n')}\n`).join('\n');
}

export function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`;
}

const assEscape = (t: string) => t.replace(/\\/g, '\\\\').replace(/[{}]/g, '').replace(/\n/g, ' ');

/**
 * Big, bold, centered captions for a 1080×1920 Short: white text with a
 * thick black outline, sitting in the lower third where faces usually aren't.
 */
export function toAss(cues: Cue[], font = 'Inter Display Black'): string {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},92,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,7,3,2,60,60,520,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const body = cues
    .map((c) => {
      const text = c.lines.map((l) => assEscape(l.toUpperCase())).join('\\N');
      // Quick pop-in so each caption feels alive.
      return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Cap,,0,0,0,,{\\fad(60,0)\\t(0,90,\\fscx108\\fscy108)\\t(90,160,\\fscx100\\fscy100)}${text}`;
    })
    .join('\n');
  return head + body + '\n';
}

/** Compact "[m:ss] text" transcript for the AI writer, trimmed to fit. */
export function compactTranscript(segs: Segment[], maxChars = 9000): string {
  const fmt = (sec: number) => {
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return (h ? `${h}:${pad(m)}` : `${m}`) + `:${pad(s % 60)}`;
  };
  const lines = segs.map((s) => `[${fmt(s.start)}] ${s.text}`);
  const full = lines.join('\n');
  if (full.length <= maxChars) return full;
  // Keep an even spread across the whole video rather than just the start.
  const keep: string[] = [];
  let used = 0;
  const step = full.length / maxChars;
  for (let i = 0; i < lines.length && used < maxChars; i += Math.max(1, Math.round(step))) {
    keep.push(lines[i]);
    used += lines[i].length + 1;
  }
  return keep.join('\n');
}
