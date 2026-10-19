import { statSync } from 'node:fs';
import type { Progress, PublishedVideo, PublishOptions, PublishResult } from '../../shared/types';
import { addToPlaylist, createPlaylist, updateVideo, uploadCaptions, uploadVideo, type VideoMeta } from './api';
import { fill, linksBlock } from './template';

const watch = (id: string) => `https://youtu.be/${id}`;

export async function publish(
  o: PublishOptions,
  emit: (p: Omit<Progress, 'kind'>) => void,
  signal?: AbortSignal,
): Promise<PublishResult> {
  const all = [...o.parts.map((p) => ({ ...p, isShort: false })), ...o.shorts.map((s) => ({ ...s, isShort: true }))];
  if (!all.length) throw new Error('Nothing to upload.');

  const sizes = all.map((a) => statSync(a.path).size);
  const totalBytes = sizes.reduce((a, b) => a + b, 0);
  const UPLOAD_SHARE = 0.92;
  let doneBytes = 0;

  const N = o.parts.length;
  const descOf = (path: string) => all.find((a) => a.path === path)?.description ?? o.description;
  const tagsOf = (path: string) => all.find((a) => a.path === path)?.tags ?? o.tags;
  const warnings: string[] = [];
  const base = (path: string, part?: number): VideoMeta => ({
    title: '',
    description: fill(descOf(path), { series: o.series, part, total: part ? N : undefined }),
    tags: tagsOf(path),
    categoryId: o.categoryId || '20',
    privacy: o.privacy,
    madeForKids: o.madeForKids,
  });

  // 1) Upload everything.
  const uploaded: Array<PublishedVideo & { isShort: boolean; part?: number }> = [];
  for (let i = 0; i < all.length; i++) {
    const item = all[i];
    const part = item.isShort ? undefined : i + 1;
    const label = item.isShort ? `Short ${i - N + 1} of ${o.shorts.length}` : `Part ${part} of ${N}`;
    const stage = `Uploading ${label}`;
    emit({ stage, ratio: (doneBytes / totalBytes) * UPLOAD_SHARE });

    const meta = { ...base(item.path, part), title: item.title };
    const id = await uploadVideo(
      item.path,
      meta,
      (r) => emit({ stage, ratio: ((doneBytes + sizes[i] * r) / totalBytes) * UPLOAD_SHARE }),
      signal,
    );
    doneBytes += sizes[i];
    uploaded.push({ path: item.path, id, url: watch(id), title: item.title, isShort: item.isShort, part });

    if (o.captions && item.captions) {
      emit({ stage: `Adding captions to ${label}`, ratio: (doneBytes / totalBytes) * UPLOAD_SHARE });
      try {
        await uploadCaptions(id, item.captions, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        warnings.push(`Captions for ${label}: ${(e as Error).message}`);
      }
    }
  }

  const parts = uploaded.filter((u) => !u.isShort);
  const shorts = uploaded.filter((u) => u.isShort);

  // 2) Playlist for the series.
  let playlistUrl: string | undefined;
  if (o.makePlaylist && parts.length > 1) {
    emit({ stage: 'Making a playlist', ratio: 0.94 });
    const pid = await createPlaylist(
      o.series,
      `Every part of ${o.series}, in order.`,
      o.privacy,
      signal,
    );
    for (let i = 0; i < parts.length; i++) await addToPlaylist(pid, parts[i].id, i, signal);
    playlistUrl = `https://www.youtube.com/playlist?list=${pid}`;
  }

  // 3) Cross-link: rewrite each part's description now that every URL exists.
  if (parts.length > 1 || shorts.length) {
    const targets = parts.map((p, i) => ({ label: `Pt ${i + 1}`, url: p.url }));
    const steps = parts.length + shorts.length;
    let step = 0;
    for (let i = 0; i < parts.length; i++) {
      emit({ stage: 'Linking all the parts together', ratio: 0.96 + (0.04 * step++) / steps });
      await updateVideo(
        parts[i].id,
        {
          ...base(parts[i].path, i + 1),
          title: parts[i].title,
          description: fill(descOf(parts[i].path), {
            series: o.series,
            part: i + 1,
            total: N,
            links: parts.length > 1 ? linksBlock(targets, i, playlistUrl) : '',
            next: parts[i + 1]?.url,
          }),
        },
        signal,
      );
    }
    const full = playlistUrl ?? parts[0]?.url;
    for (const s of shorts) {
      emit({ stage: 'Linking Shorts to the full video', ratio: 0.96 + (0.04 * step++) / steps });
      if (!full) continue;
      await updateVideo(
        s.id,
        {
          ...base(s.path),
          title: s.title,
          description: fill(`Watch the full video: ${full}\n\n${descOf(s.path)}`, { series: o.series }),
        },
        signal,
      );
    }
  }

  emit({ stage: 'Done', ratio: 1 });
  return {
    videos: uploaded.map(({ path, id, url, title }) => ({ path, id, url, title })),
    playlistUrl,
    warnings: warnings.length ? warnings : undefined,
  };
}
