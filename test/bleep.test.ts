import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBadWords, levelOf, maskText } from '../src/main/ai/badwords';
import { mergeWords, toWords } from '../src/main/ai/words';
import { bleepVideo, joinSpans, makeBleeper, soundBite } from '../src/main/engine/bleep';
import { ffmpegBin, runFfmpeg } from '../src/main/engine/ffmpeg';
import type { Word } from '../src/shared/types';

const W = (s: string): Word[] => s.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.2 }));
const found = (s: string, extra?: string[]) => findBadWords(W(s), extra).map((h) => `${h.level}:${h.word}`);

// everyday words that contain a bad one must never be beeped
for (const ok of ['class', 'assess', 'pass', 'ammo', 'grass', 'Scunthorpe', 'shiitake', 'hello', 'Dickens', 'cockpit', 'title', 'peacock', 'assassin', 'assist', 'shell', 'button', 'snigger', 'night', 'duck', 'ship', 'sheet', 'truck', 'massive', 'Hancock'])
  assert.equal(levelOf(ok), null, ok);
for (const bad of ['Fuck', 'fucking,', 'motherfucker!', 'bullshit.', 'SHIT', 'bitches', 'asshole', 'f***', 'clusterfuck']) assert.equal(levelOf(bad), 'strong', bad);
for (const mild of ['damn', 'goddamn', 'hell', 'badass', 'pissed']) assert.equal(levelOf(mild), 'mild', mild);

assert.deepEqual(found('oh shit that is damn good'), ['strong:shit', 'mild:damn']);
assert.deepEqual(found('you mother fucker stop'), ['strong:motherfucker']);
assert.deepEqual(found('what the duck was that'), ['unsure:duck']);
assert.deepEqual(found('look at the duck over there'), []);
assert.deepEqual(found('shut the front up now'), ['unsure:front']);
assert.deepEqual(found('my friend Big Mike is here', ['big mike']), ['custom:big mike']);
const [h] = findBadWords(W('oh shit dude'));
assert.ok(h.start < 0.4 && h.end > 0.6 && h.end <= 0.83, 'beep covers the word and stops by the next one');

const rules = { mild: false, extra: ['big mike'], skip: ['bitch'] };
assert.equal(maskText('Oh shit, damn bitch, Big Mike!', rules), 'Oh s***, damn bitch, B** M***!');

const ws = toWords({ tokens: [' Bull', 'sh', 'it', '.', ' No'], timestamps: [1, 1.2, 1.3, 1.6, 2], durations: [0.2, 0.1, 0.1, 0.4, 0.1] }, 10);
assert.deepEqual(ws.map((w) => w.text), ['Bullshit.', 'No']);
assert.ok(Math.abs(ws[0].end - 11.4) < 1e-9, 'punctuation does not stretch the beep');
const all = [{ text: 'hey', start: 5, end: 5.2 }];
mergeWords(all, [{ text: 'Hey,', start: 5.1, end: 5.3 }, { text: 'hey', start: 6, end: 6.2 }]);
assert.equal(all.length, 2, 'overlap is not counted twice');

assert.deepEqual(joinSpans([{ start: 3, end: 4 }, { start: 1, end: 2 }, { start: 1.5, end: 2.5 }]), [{ start: 1, end: 2.5 }, { start: 3, end: 4 }]);

// result must not depend on how the audio happens to be chunked
const spans = [{ start: 0.1, end: 0.3 }, { start: 0.5, end: 0.9 }];
const whole = new Float32Array(2 * 8000).fill(0.5);
makeBleeper(spans, 8000, 2, 'beep')(whole);
const pieces = new Float32Array(2 * 8000).fill(0.5);
const edit = makeBleeper(spans, 8000, 2, 'beep');
for (let i = 0; i < pieces.length; i += 2 * 333) edit(pieces.subarray(i, Math.min(pieces.length, i + 2 * 333)));
assert.deepEqual(pieces, whole);
assert.equal(whole[0], 0.5);
assert.equal(whole[2 * 3200], 0.5, 'sound between beeps is untouched');

const level = (file: string, track: number, from: number, len: number, band: string) => {
  const r = spawnSync(ffmpegBin(), ['-hide_banner', '-i', file, '-map', `0:a:${track}`, '-af', `atrim=${from}:${from + len},${band}volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume: (-?[\d.]+|-inf)/.exec(r.stderr)?.[1] ?? NaN);
};
const streams = (f: string) => spawnSync(ffmpegBin(), ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
const videoHash = (f: string) => spawnSync(ffmpegBin(), ['-v', 'error', '-i', f, '-map', '0:v', '-c', 'copy', '-f', 'md5', '-'], { encoding: 'utf8' }).stdout;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clipkit-bleep-test-'));
  const tone = (hz: number) => ['-f', 'lavfi', '-i', `sine=f=${hz}:d=12:r=48000,volume=4`];
  const mk = (out: string, codec: string[]) =>
    runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=12', ...tone(300), ...tone(200), '-map', '0', '-map', '1', '-map', '2', ...codec, '-y', out]);
  const beeps = [{ start: 3, end: 4 }, { start: 8, end: 9 }];
  for (const [ext, codec] of [
    ['mp4', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']],
    ['mkv', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']],
    ['webm', ['-c:v', 'libvpx', '-deadline', 'realtime', '-c:a', 'libopus']],
  ] as Array<[string, string[]]>) {
    const src = join(dir, `My 100% Game.${ext}`);
    await mk(src, codec);
    const r = await bleepVideo(src, beeps, 'beep', () => {});
    assert.equal(r.name, `My 100% Game (Clean).${ext}`);
    assert.ok(Math.abs(r.duration - 12) < 0.1, `length kept: ${r.duration}`);
    assert.equal((streams(r.path).match(/Audio:/g) ?? []).length, 2, 'both tracks kept');
    if (ext !== 'webm') assert.equal(videoHash(r.path), videoHash(src), 'picture is byte-for-byte the same');
    for (const t of [0, 1]) {
      const voice = 'lowpass=f=400,lowpass=f=400,lowpass=f=400,';
      assert.ok(level(r.path, t, 5, 1, voice) - level(r.path, t, 3.1, 0.8, voice) > 15, 'voice gone under the beep');
      assert.ok(level(r.path, t, 8.1, 0.8, '') > -30, 'beep is there');
      assert.ok(Math.abs(level(r.path, t, 5, 1, '') - level(src, t, 5, 1, '')) < 1, 'rest is unchanged');
    }
  }
  const src = join(dir, 'My 100% Game.mp4');
  const again = await bleepVideo(src, beeps, 'mute', () => {});
  assert.equal(again.name, 'My 100% Game (Clean) (2).mp4');
  assert.ok(!(level(again.path, 0, 3.1, 0.8, '') > -60), 'silence is silent');
  assert.match(await soundBite(src, beeps[0]), /^data:audio\/wav;base64,UklGR/);

  const ctrl = new AbortController();
  await assert.rejects(bleepVideo(src, beeps, 'beep', (p) => p.ratio > 0 && ctrl.abort(), ctrl.signal), /Cancelled/);
  assert.equal(readdirSync(dir).filter((f) => f.includes('(3)')).length, 0, 'cancel leaves no half-made file');
  console.log('BLEEP OK');
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
