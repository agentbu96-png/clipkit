import { split } from '../src/main/engine/split';
import { makeShorts, pickMoments } from '../src/main/engine/shorts';
import { snapToSilence } from '../src/main/engine/smart';
import { probe } from '../src/main/engine/probe';
import assert from 'node:assert/strict';
import { fill, linksBlock } from '../src/main/youtube/template';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFfmpeg } from '../src/main/engine/ffmpeg';

let input = process.argv[2];
(async () => {
  if (!input) {
    // 4-minute test clip: quiet gaps every minute, loud bursts every 70s.
    input = join(mkdtempSync(join(tmpdir(), 'clipkit-')), 'My Game 100%.mp4');
    await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=240', '-f', 'lavfi', '-i',
      "aevalsrc='0.05*sin(2*PI*440*t)*(1+10*between(mod(t,70),50,56))*(1-between(mod(t,60),28,31))':s=48000:d=240",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-c:a', 'aac', '-shortest', '-y', input]);
  }
  // pure logic
  const T = '{series} — Part {part} of {total}\n{next}\n\n{links}\n\nFollow me on Twitch!';
  const links = linksBlock([{ label: 'Pt 1', url: 'u1' }, { label: 'Pt 2', url: 'u2' }], 0, 'pl');
  const p1 = fill(T, { series: 'MW4', part: 1, total: 2, links, next: 'u2' });
  assert.ok(p1.startsWith('MW4 — Part 1 of 2\nNext part: u2\n\nWATCH ALL PARTS'), p1);
  assert.ok(p1.includes('▶ Pt 1: u1  ← you are here') && p1.includes('Full playlist: pl') && p1.endsWith('Follow me on Twitch!'));
  assert.equal(fill(T, { series: 'MW4' }), 'Follow me on Twitch!');
  assert.deepEqual(snapToSilence([100], [{ start: 80, end: 82 }, { start: 110, end: 111 }], 30, 10), [110.5]);
  assert.deepEqual(snapToSilence([100], [{ start: 10, end: 12 }], 30, 10), [100]);
  const curve = Array.from({ length: 600 }, (_, i) => (i >= 300 && i < 320 ? -10 : -30));
  const m = pickMoments(curve, 30, 3);
  assert.ok(m[0].start >= 280 && m[0].start <= 305, 'loud window found: ' + m[0].start);
  assert.equal(m.length, 3);

  const log = (p: any) => process.stdout.write(`\r${p.stage} ${p.ratio >= 0 ? Math.round(p.ratio * 100) + '%' : ''}      `);
  const info = await probe(input);
  console.log('\nprobe', info.duration, info.width, info.height, info.hasAudio);

  const r1 = await split({ input, parts: 4, smart: false, smartWindow: 90 }, log);
  console.log('\nplain', r1.parts.map((p) => p.duration.toFixed(1)).join(' '));
  assert.equal(r1.parts.length, 4);

  const r2 = await split({ input, parts: 3, smart: true, smartWindow: 30 }, log);
  console.log('\nsmart', r2.parts.map((p) => p.duration.toFixed(1)).join(' '));
  assert.equal(r2.parts.length, 3);

  for (const style of ['crop', 'blur'] as const) {
    const r3 = await makeShorts({ input, count: 2, length: 15, style }, log);
    const s = await probe(r3.shorts[0].path);
    console.log(`\nshorts ${style}`, r3.shorts.map((x) => x.start), s.width + 'x' + s.height, s.duration.toFixed(1));
    assert.equal(s.width, 1080); assert.equal(s.height, 1920);
  }
  console.log('ALL OK');
})().catch((e) => { console.error('\nFAIL', e); process.exit(1); });
