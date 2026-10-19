import { app } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Cancelled } from '../engine/ffmpeg';

// On-computer speech model (Whisper base.en, 8-bit) + voice detector.
// Downloaded once (~160 MB) on first use, then works offline.
interface ModelFile {
  name: string;
  size: number;
  sha256: string;
}

export const SPEECH_FILES: ModelFile[] = [
  { name: 'base.en-encoder.int8.onnx', size: 29_120_534, sha256: 'ef6b936f4c9b1d90a3b68634b60c4ed8576b26172b33c2535ec0e933c9edb823' },
  { name: 'base.en-decoder.int8.onnx', size: 130_669_978, sha256: 'f7162ad6db2dbef16cfaeaa7f945b9d7dd9c1b8d472f6aca82f2273d185e4d41' },
  { name: 'base.en-tokens.txt', size: 835_554, sha256: '306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930' },
  { name: 'silero_vad.onnx', size: 643_854, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
];

// Our own copy first (GitHub is fast and reliable); the original authors' as backup.
const MIRRORS = (name: string) => [
  `https://github.com/agentbu96-png/clipkit/releases/download/models-v1/${name}`,
  name === 'silero_vad.onnx'
    ? 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'
    : `https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base.en/resolve/main/${name}`,
];

export const modelDir = () => {
  const d = process.env.CLIPKIT_MODELS ?? join(app.getPath('userData'), 'models', 'whisper-base-en');
  mkdirSync(d, { recursive: true });
  return d;
};

export const modelPath = (name: string) => join(modelDir(), name);

const present = (f: ModelFile) => {
  const p = modelPath(f.name);
  return existsSync(p) && statSync(p).size === f.size;
};

export const speechReady = () => SPEECH_FILES.every(present);

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

/** Downloads any missing model files. `onProgress` gets 0..1 over all bytes. */
export async function ensureSpeechModel(onProgress: (r: number) => void, signal?: AbortSignal): Promise<void> {
  const missing = SPEECH_FILES.filter((f) => !present(f));
  if (!missing.length) return;
  const total = missing.reduce((a, f) => a + f.size, 0);
  let done = 0;

  for (const f of missing) {
    const dest = modelPath(f.name);
    const tmp = `${dest}.part`;
    let ok = false;
    let lastErr: unknown;
    for (const url of MIRRORS(f.name)) {
      if (signal?.aborted) throw new Cancelled();
      try {
        const res = await fetch(url, { signal, redirect: 'follow' });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        let got = 0;
        const counted = Readable.fromWeb(res.body as never).on('data', (c: Buffer) => {
          got += c.length;
          onProgress(Math.min(1, (done + got) / total));
        });
        await pipeline(counted, createWriteStream(tmp), { signal });
        if (statSync(tmp).size !== f.size || (await sha256(tmp)) !== f.sha256) throw new Error('Download was damaged');
        renameSync(tmp, dest);
        ok = true;
        break;
      } catch (e) {
        rmSync(tmp, { force: true });
        if (signal?.aborted) throw new Cancelled();
        lastErr = e;
      }
    }
    if (!ok) {
      throw new Error(
        `Couldn't download the captions model. Check your internet and try again. (${String((lastErr as Error)?.message ?? lastErr)})`,
      );
    }
    done += f.size;
    onProgress(done / total);
  }
}
