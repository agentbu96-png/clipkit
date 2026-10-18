import { spawn } from 'node:child_process';
import { ffmpegBin } from './ffmpeg';
import { probe } from './probe';

function frameAt(input: string, t: number): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(
      ffmpegBin(),
      ['-hide_banner', '-v', 'error', '-ss', t.toFixed(2), '-i', input, '-frames:v', '1', '-vf', 'scale=-2:112',
        '-q:v', '6', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'],
      { windowsHide: true },
    );
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', () => resolve(''));
    child.on('close', () => {
      const b = Buffer.concat(chunks);
      resolve(b.length ? `data:image/jpeg;base64,${b.toString('base64')}` : '');
    });
  });
}

/** Evenly spaced frames for the timeline film strip. */
export async function thumbnails(input: string, count: number): Promise<string[]> {
  const { duration } = await probe(input);
  const times = Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count);
  const out: string[] = new Array(count).fill('');
  let next = 0;
  const worker = async () => {
    while (next < times.length) {
      const i = next++;
      out[i] = await frameAt(input, times[i]);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}
