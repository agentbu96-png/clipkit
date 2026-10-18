import { statSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { VideoInfo } from '../../shared/types';
import { runFfprobe } from './ffmpeg';

interface ProbeJson {
  format?: { duration?: string };
  streams?: Array<{
    codec_type?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    duration?: string;
    side_data_list?: Array<{ rotation?: number }>;
  }>;
}

function rate(r?: string): number {
  if (!r) return 0;
  const [a, b] = r.split('/').map(Number);
  return b ? a / b : a || 0;
}

export async function probe(path: string): Promise<VideoInfo> {
  const raw = await runFfprobe(['-print_format', 'json', '-show_format', '-show_streams', path]);
  const j = JSON.parse(raw) as ProbeJson;
  const streams = j.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error('That file has no video in it.');

  const duration = Number(j.format?.duration ?? v.duration ?? 0);
  if (!(duration > 0)) throw new Error('Could not read how long this video is.');

  // Phone videos store portrait as landscape + a rotate flag.
  const rot = Math.abs(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180;
  const w = v.width ?? 0;
  const h = v.height ?? 0;

  return {
    path,
    name: basename(path),
    dir: dirname(path),
    size: statSync(path).size,
    duration,
    width: rot === 90 ? h : w,
    height: rot === 90 ? w : h,
    fps: Math.round(rate(v.avg_frame_rate) * 100) / 100,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}
