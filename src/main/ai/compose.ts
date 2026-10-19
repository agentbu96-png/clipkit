// Pure helpers that turn the AI's raw answer into safe YouTube metadata.
import type { Chapter } from '../../shared/types';

export interface AiAnswer {
  title: string;
  hook: string;
  summary: string;
  chapters: Array<{ at: number; label: string }>;
  tags: string[];
  hashtags: string[];
  pinnedComment?: string;
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s % 60).padStart(2, '0')}`;
}

/**
 * YouTube only shows chapters when: the first is at 0:00, there are at
 * least 3, and each lasts 10s or more. Anything that breaks the rules is
 * fixed or dropped so the timestamps always work.
 */
export function validChapters(raw: Array<{ at: number; label: string }>, duration: number): Chapter[] {
  const sorted = raw
    .filter((c) => Number.isFinite(c.at) && c.label?.trim())
    .map((c) => ({ at: Math.max(0, Math.floor(c.at)), label: c.label.trim().replace(/\s+/g, ' ').slice(0, 60) }))
    .filter((c) => c.at <= duration - 10)
    .sort((a, b) => a.at - b.at);
  const out: Chapter[] = [];
  for (const c of sorted) {
    if (!out.length) out.push({ at: 0, label: c.label });
    else if (c.at - out[out.length - 1].at >= 10) out.push(c);
  }
  return out.length >= 3 ? out : [];
}

export function chaptersBlock(ch: Chapter[]): string {
  return ch.length ? ch.map((c) => `${clock(c.at)} ${c.label}`).join('\n') : '';
}

const norm = (t: string) => t.toLowerCase().replace(/^#/, '').replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

/** The user's saved tags first, then the AI's; no repeats; YouTube's 500-char cap. */
export function mergeTags(ai: string[], mine: string[], budget = 470): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let used = 0;
  for (const t of [...mine, ...ai]) {
    const n = norm(t);
    if (!n || n.length > 60 || seen.has(n)) continue;
    const cost = n.length + (n.includes(' ') ? 2 : 0) + 1;
    if (used + cost > budget) continue;
    seen.add(n);
    out.push(n);
    used += cost;
  }
  return out;
}

export function hashtagLine(tags: string[]): string {
  const clean = [...new Set(tags.map((t) => t.replace(/[^\p{L}\p{N}]/gu, '')).filter((t) => t.length > 1))].slice(0, 3);
  return clean.map((t) => `#${t}`).join(' ');
}

export function cleanTitle(t: string, isShort: boolean): string {
  let s = t.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (isShort && !/#shorts/i.test(s)) s = `${s} #Shorts`;
  return s.length > 100 ? s.slice(0, 99).trimEnd() + '…' : s;
}

/**
 * Final description layout, top to bottom. YouTube shows ~2 lines before
 * "more", so the hook and the creator's own links (their template, with
 * {links} {next}…) come first; the summary, chapters and hashtags follow.
 */
export function composeDescription(a: AiAnswer, template: string, chapters: Chapter[]): string {
  const blocks = [
    a.hook.trim(),
    template.trim(),
    a.summary.trim(),
    chapters.length ? `CHAPTERS\n${chaptersBlock(chapters)}` : '',
    hashtagLine(a.hashtags),
  ].filter(Boolean);
  return blocks.join('\n\n').replace(/[<>]/g, '');
}
