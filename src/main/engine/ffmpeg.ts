import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

// Electron packs node_modules into app.asar, but binaries can't run from
// inside an archive. electron-builder unpacks them next to it.
function unpacked(p: string): string {
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function resolveBin(envVar: string, mod: () => string): string {
  const fromEnv = process.env[envVar];
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return unpacked(mod());
}

let ffmpegPath: string | undefined;
let ffprobePath: string | undefined;

export function ffmpegBin(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (ffmpegPath ??= resolveBin('CLIPKIT_FFMPEG', () => require('ffmpeg-static') as string));
}

export function ffprobeBin(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (ffprobePath ??= resolveBin('CLIPKIT_FFPROBE', () => (require('ffprobe-static') as { path: string }).path));
}

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Total media seconds this run covers; enables ratio progress. */
  total?: number;
  onProgress?: (ratio: number) => void;
  onStderrLine?: (line: string) => void;
  /** Working folder (lets filters like `ass` use short relative paths). */
  cwd?: string;
}

/**
 * Runs ffmpeg with machine-readable progress on stdout.
 * Resolves with the full stderr text (useful for analysis filters).
 */
export function runFfmpeg(args: string[], o: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Cancelled());
    const child = spawn(ffmpegBin(), ['-hide_banner', '-nostdin', '-progress', 'pipe:1', '-nostats', ...args], {
      windowsHide: true,
      cwd: o.cwd,
    });

    let stderr = '';
    let errBuf = '';
    let outBuf = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      outBuf += chunk;
      let i: number;
      while ((i = outBuf.indexOf('\n')) >= 0) {
        const line = outBuf.slice(0, i).trim();
        outBuf = outBuf.slice(i + 1);
        if (o.total && o.onProgress && line.startsWith('out_time_us=')) {
          const us = Number(line.slice(12));
          if (Number.isFinite(us)) o.onProgress(Math.min(1, Math.max(0, us / 1e6 / o.total)));
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 4_000_000) stderr = stderr.slice(-2_000_000);
      if (!o.onStderrLine) return;
      errBuf += chunk;
      const lines = errBuf.split(/\r?\n|\r/);
      errBuf = lines.pop() ?? '';
      for (const l of lines) o.onStderrLine(l);
    });

    const onAbort = () => child.kill('SIGKILL');
    o.signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (e) => {
      o.signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
    child.on('close', (code) => {
      o.signal?.removeEventListener('abort', onAbort);
      if (o.signal?.aborted) return reject(new Cancelled());
      if (errBuf && o.onStderrLine) o.onStderrLine(errBuf);
      if (code === 0) resolve(stderr);
      else reject(new Error(lastLines(stderr) || `ffmpeg exited with code ${code}`));
    });
  });
}

export function runFfprobe(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobeBin(), ['-v', 'error', ...args], { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (out += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (err += c));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || 'Could not read this file'))));
  });
}

function lastLines(s: string, n = 3): string {
  return s.trim().split(/\r?\n/).slice(-n).join('\n');
}

/** Seconds → "1:02:03" or "2:03". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? `${h}:` : '') + `${mm}:${String(r).padStart(2, '0')}`;
}
