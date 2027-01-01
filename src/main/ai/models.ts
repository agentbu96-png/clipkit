import { app } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Cancelled } from '../engine/ffmpeg';

// On-computer listening models. Each downloads once, on first use, then works offline.
interface ModelFile {
  name: string;
  size: number;
  sha256: string;
}

export interface ModelSet {
  dir: string;
  env: string; // test override for the folder
  label: string;
  files: ModelFile[];
  urls: (name: string) => string[]; // tried in order
}

const OURS = 'https://github.com/agentbu96-png/clipkit/releases/download';

/** Captions: Whisper base.en (8-bit) + voice detector, ~160 MB. */
export const CAPTIONS: ModelSet = {
  dir: 'whisper-base-en',
  env: 'CLIPKIT_MODELS',
  label: 'captions model',
  files: [
    { name: 'base.en-encoder.int8.onnx', size: 29_120_534, sha256: 'ef6b936f4c9b1d90a3b68634b60c4ed8576b26172b33c2535ec0e933c9edb823' },
    { name: 'base.en-decoder.int8.onnx', size: 130_669_978, sha256: 'f7162ad6db2dbef16cfaeaa7f945b9d7dd9c1b8d472f6aca82f2273d185e4d41' },
    { name: 'base.en-tokens.txt', size: 835_554, sha256: '306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930' },
    { name: 'silero_vad.onnx', size: 643_854, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
  ],
  // Our own copy first (GitHub is fast and reliable); the original authors' as backup.
  urls: (name) => [
    `${OURS}/models-v1/${name}`,
    name === 'silero_vad.onnx'
      ? 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'
      : `https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base.en/resolve/main/${name}`,
  ],
};

/** Bleep: NVIDIA Parakeet TDT 0.6B v2 (8-bit, CC-BY-4.0), ~660 MB. Knows when each word was said. */
export const WORDS: ModelSet = {
  dir: 'parakeet-tdt-v2',
  env: 'CLIPKIT_WORD_MODELS',
  label: 'listening model',
  files: [
    { name: 'encoder.int8.onnx', size: 42_502_569, sha256: '742e2e690c0e3c4196a7563c78152828e6c11a8c91f8c9152844ea8541355837' },
    { name: 'encoder.int8.weights', size: 609_820_416, sha256: 'b6678f0e972a038eb45f0f891c3a6be4a810131570e1d4b4702112a7b5aacfbb' },
    { name: 'decoder.int8.onnx', size: 7_257_753, sha256: '4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41' },
    { name: 'joiner.int8.onnx', size: 1_739_080, sha256: '77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428' },
    { name: 'tokens.txt', size: 9_384, sha256: 'ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d' },
  ],
  urls: (name) => [`${OURS}/models-v2/${name}`],
};

export const modelDir = (m: ModelSet) => {
  const d = process.env[m.env] ?? join(app.getPath('userData'), 'models', m.dir);
  mkdirSync(d, { recursive: true });
  return d;
};

export const modelPath = (m: ModelSet, name: string) => join(modelDir(m), name);

const present = (m: ModelSet, f: ModelFile) => {
  const p = modelPath(m, f.name);
  return existsSync(p) && statSync(p).size === f.size;
};

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

/** Downloads any missing model files. `onProgress` gets 0..1 over all bytes. */
export async function ensureModel(m: ModelSet, onProgress: (r: number) => void, signal?: AbortSignal): Promise<void> {
  const missing = m.files.filter((f) => !present(m, f));
  if (!missing.length) return;
  const total = missing.reduce((a, f) => a + f.size, 0);
  let done = 0;

  for (const f of missing) {
    const dest = modelPath(m, f.name);
    const tmp = `${dest}.part`;
    let ok = false;
    let lastErr: unknown;
    for (const url of m.urls(f.name)) {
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
        `Couldn't download the ${m.label}. Check your internet and try again. (${String((lastErr as Error)?.message ?? lastErr)})`,
      );
    }
    done += f.size;
    onProgress(done / total);
  }
}
