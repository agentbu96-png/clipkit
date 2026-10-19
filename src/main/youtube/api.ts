import { open, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Cancelled } from '../engine/ffmpeg';
import { accessToken } from './auth';

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos';
const CHUNK = 16 * 1024 * 1024; // must be a multiple of 256 KiB

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new Cancelled())), { once: true });
  });

interface GoogleError {
  error?: { message?: string; errors?: Array<{ reason?: string }> };
}

function friendly(status: number, body: GoogleError): Error {
  const reason = body.error?.errors?.[0]?.reason ?? '';
  const map: Record<string, string> = {
    quotaExceeded: 'ClipKit hit its daily YouTube limit. Uploads reset at midnight Pacific time.',
    uploadLimitExceeded: 'Your channel hit its daily upload limit. Try again tomorrow.',
    youtubeSignupRequired: 'This Google account has no YouTube channel yet. Create one at youtube.com first.',
    forbidden: 'YouTube said no to that request.',
  };
  return new Error(map[reason] ?? body.error?.message ?? `YouTube error (${status})`);
}

/** JSON request with auth, one 401 retry, and backoff on 429/5xx. */
async function call<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      signal,
      headers: { authorization: `Bearer ${await accessToken()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
    const j = (await res.json().catch(() => ({}))) as GoogleError;
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < 5) {
      await sleep(2 ** attempt * 1000 + Math.random() * 500, signal);
      continue;
    }
    throw friendly(res.status, j);
  }
}

export async function myChannel(): Promise<{ title: string; thumb?: string } | null> {
  const j = await call<{ items?: Array<{ snippet: { title: string; thumbnails?: { default?: { url: string } } } }> }>(
    'GET',
    `${API}/channels?part=snippet&mine=true`,
  );
  const s = j.items?.[0]?.snippet;
  return s ? { title: s.title, thumb: s.thumbnails?.default?.url } : null;
}

export interface VideoMeta {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacy: 'private' | 'unlisted' | 'public';
  madeForKids: boolean;
}

const mime = (p: string) =>
  ({ '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm' })[
    extname(p).toLowerCase()
  ] ?? 'application/octet-stream';

const clampTitle = (t: string) => (t.length > 100 ? t.slice(0, 99) + '…' : t);
const clampDesc = (d: string) => d.replace(/[<>]/g, '').slice(0, 5000);

function snippet(m: VideoMeta) {
  return {
    title: clampTitle(m.title.replace(/[<>]/g, '')),
    description: clampDesc(m.description),
    tags: m.tags.slice(0, 30),
    categoryId: m.categoryId,
  };
}

/** Resumable upload in chunks. Survives dropped connections. Returns video id. */
export async function uploadVideo(
  path: string,
  meta: VideoMeta,
  onProgress: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const size = (await stat(path)).size;
  const type = mime(path);

  const init = await fetch(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    signal,
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-length': String(size),
      'x-upload-content-type': type,
    },
    body: JSON.stringify({
      snippet: snippet(meta),
      status: { privacyStatus: meta.privacy, selfDeclaredMadeForKids: meta.madeForKids },
    }),
  });
  if (!init.ok) throw friendly(init.status, (await init.json().catch(() => ({}))) as GoogleError);
  const session = init.headers.get('location');
  if (!session) throw new Error('YouTube did not start the upload. Try again.');

  const fh = await open(path, 'r');
  try {
    let offset = 0;
    let failures = 0;
    while (offset < size) {
      if (signal?.aborted) throw new Cancelled();
      const len = Math.min(CHUNK, size - offset);
      const buf = Buffer.allocUnsafe(len);
      await fh.read(buf, 0, len, offset);
      try {
        const res = await fetch(session, {
          method: 'PUT',
          signal,
          headers: {
            authorization: `Bearer ${await accessToken()}`,
            'content-length': String(len),
            'content-range': `bytes ${offset}-${offset + len - 1}/${size}`,
          },
          body: buf,
        });
        if (res.status === 200 || res.status === 201) {
          onProgress(1);
          return ((await res.json()) as { id: string }).id;
        }
        if (res.status === 308) {
          offset = nextOffset(res.headers.get('range'));
          failures = 0;
          onProgress(offset / size);
          continue;
        }
        if (res.status === 404 || res.status === 410) throw new Error('The upload expired. Try again.');
        if (res.status < 500 && res.status !== 429) {
          throw friendly(res.status, (await res.json().catch(() => ({}))) as GoogleError);
        }
        throw new RetryableError(`HTTP ${res.status}`);
      } catch (e) {
        if (signal?.aborted || e instanceof Cancelled) throw new Cancelled();
        const network = e instanceof RetryableError || e instanceof TypeError;
        if (!network || ++failures > 8) throw e;
        await sleep(Math.min(60_000, 2 ** failures * 1000), signal);
        offset = await queryOffset(session, size, signal);
        onProgress(offset / size);
      }
    }
    throw new Error('Upload ended early. Try again.');
  } finally {
    await fh.close();
  }
}

class RetryableError extends Error {}

function nextOffset(range: string | null): number {
  const m = range ? /bytes=\d+-(\d+)/.exec(range) : null;
  return m ? Number(m[1]) + 1 : 0;
}

async function queryOffset(session: string, size: number, signal?: AbortSignal): Promise<number> {
  const res = await fetch(session, {
    method: 'PUT',
    signal,
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-length': '0', 'content-range': `bytes */${size}` },
  });
  if (res.status === 308) return nextOffset(res.headers.get('range'));
  if (res.status === 200 || res.status === 201) return size;
  throw new RetryableError(`HTTP ${res.status}`);
}

export async function updateVideo(id: string, meta: VideoMeta, signal?: AbortSignal): Promise<void> {
  await call('PUT', `${API}/videos?part=snippet`, { id, snippet: snippet(meta) }, signal);
}

export async function createPlaylist(title: string, description: string, privacy: string, signal?: AbortSignal) {
  const j = await call<{ id: string }>(
    'POST',
    `${API}/playlists?part=snippet,status`,
    { snippet: { title: clampTitle(title), description: clampDesc(description) }, status: { privacyStatus: privacy } },
    signal,
  );
  return j.id;
}

export async function addToPlaylist(playlistId: string, videoId: string, position: number, signal?: AbortSignal) {
  await call(
    'POST',
    `${API}/playlistItems?part=snippet`,
    { snippet: { playlistId, position, resourceId: { kind: 'youtube#video', videoId } } },
    signal,
  );
}

/** Attaches an .srt file to a video as English captions. */
export async function uploadCaptions(videoId: string, srtPath: string, signal?: AbortSignal): Promise<void> {
  const { readFile } = await import('node:fs/promises');
  const srt = await readFile(srtPath);
  const boundary = `clipkit${Date.now().toString(36)}`;
  const meta = JSON.stringify({ snippet: { videoId, language: 'en', name: 'English', isDraft: false } });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
    srt,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart', {
      method: 'POST',
      signal,
      headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (res.ok) return;
    const j = (await res.json().catch(() => ({}))) as GoogleError;
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(2 ** attempt * 1500, signal);
      continue;
    }
    throw friendly(res.status, j);
  }
}
