import { writeFileSync } from 'node:fs';
import { parse, join, dirname } from 'node:path';
import type { Progress, WriteRequest, WriteResult, WrittenMeta } from '../../shared/types';
import { Cancelled } from '../engine/ffmpeg';
import { getSettings } from '../store';
import { accessToken, isSignedIn } from '../youtube/auth';
import { maskText } from './badwords';
import { LONG_FORM, compactTranscript, slice, toCues, toSrt } from './captions';
import { cleanTitle, composeDescription, mergeTags, validChapters, type AiAnswer } from './compose';
import { transcribe } from './transcribe';

declare const __CLIPKIT_AI_URL__: string;
export const AI_URL = __CLIPKIT_AI_URL__;
export const aiConfigured = () => Boolean(AI_URL);

type Emit = (p: Omit<Progress, 'kind'>) => void;

interface AiRequest {
  kind: 'full' | 'part' | 'short';
  series: string;
  part?: number;
  total?: number;
  duration: number;
  transcript: string;
  channelLinks: string; // the creator's own template, so the AI knows their brand
}

async function askAi(body: AiRequest, signal?: AbortSignal): Promise<AiAnswer> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(AI_URL, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await accessToken()}` },
      body: JSON.stringify(body),
    });
    if (res.ok) return (await res.json()) as AiAnswer;
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if ((res.status === 429 || res.status >= 500) && attempt < 3 && res.status !== 402) {
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
      continue;
    }
    throw new Error(j.error ?? `The writing helper is unavailable right now (${res.status}).`);
  }
}

/**
 * Listens to the source video once, then for every part / Short:
 * cuts out its stretch of the transcript, saves captions (.srt) beside
 * the file, and asks the AI for a title, description, tags and chapters.
 */
export async function autoWrite(o: WriteRequest, emit: Emit, signal?: AbortSignal): Promise<WriteResult> {
  if (!aiConfigured()) throw new Error('Auto-write is not set up in this build yet.');
  if (!isSignedIn()) throw new Error('Connect YouTube first. ClipKit uses it to check it’s you.');
  if (!o.items.length) throw new Error('Nothing to write for.');

  const LISTEN = 0.75;
  let all = await transcribe(o.source, (p) => emit({ ...p, ratio: p.ratio < 0 ? -1 : p.ratio * LISTEN }), signal);
  const settings = getSettings();
  if (o.mask) all = all.map((s) => ({ ...s, text: maskText(s.text, settings.bleepRules) }));
  const out: WrittenMeta[] = [];

  for (let i = 0; i < o.items.length; i++) {
    if (signal?.aborted) throw new Cancelled();
    const it = o.items[i];
    const label = it.kind === 'short' ? 'Short' : it.kind === 'part' ? `Part ${it.part}` : 'the video';
    emit({ stage: `Writing ${label}`, ratio: LISTEN + ((1 - LISTEN) * i) / o.items.length });

    const segs = slice(all, it.start, it.start + it.duration);

    let captions: string | undefined;
    if (o.captions && segs.length) {
      const { name } = parse(it.path);
      captions = join(dirname(it.path), `${name}.srt`);
      writeFileSync(captions, toSrt(toCues(segs, LONG_FORM)), 'utf8');
    }

    const ai = await askAi(
      {
        kind: it.kind,
        series: o.series,
        part: it.part,
        total: it.total,
        duration: Math.round(it.duration),
        transcript: segs.length ? compactTranscript(segs, it.kind === 'short' ? 2500 : 9000) : '(no talking in this video)',
        channelLinks: settings.descriptionTemplate.slice(0, 1500),
      },
      signal,
    );

    const chapters = it.kind === 'short' ? [] : validChapters(ai.chapters ?? [], it.duration);
    out.push({
      path: it.path,
      title: cleanTitle(ai.title ?? o.series, it.kind === 'short'),
      description: composeDescription(
        { ...ai, hook: ai.hook ?? '', summary: ai.summary ?? '', hashtags: ai.hashtags ?? [] },
        settings.descriptionTemplate,
        chapters,
      ),
      tags: mergeTags(ai.tags ?? [], settings.tags),
      chapters,
      pinnedComment: ai.pinnedComment,
      captions,
    });
  }

  emit({ stage: 'Done', ratio: 1 });
  return { items: out };
}
