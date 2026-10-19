import assert from 'node:assert/strict';
import { LONG_FORM, SHORTS, cleanSegments, compactTranscript, slice, srtTime, toAss, toCues, toSrt } from '../src/main/ai/captions';
import { cleanTitle, composeDescription, mergeTags, validChapters, clock } from '../src/main/ai/compose';

const segs = cleanSegments([
  { start: 0, end: 3, text: ' [Music] Okay let us go, we are dropping in right now ' },
  { start: 3.5, end: 9, text: 'There is a sniper on that roof, watch out, he is right there on the left side' },
  { start: 12, end: 13, text: '♪♪' },
  { start: 70, end: 75, text: 'Nice shot!' },
]);
assert.equal(segs.length, 3, 'noise dropped');
assert.ok(!segs[0].text.includes('Music'));

const part = slice(segs, 60, 120);
assert.equal(part.length, 1);
assert.equal(part[0].start, 10, 'times are shifted to the part');

for (const preset of [LONG_FORM, SHORTS]) {
  const cues = toCues(segs, preset);
  for (const c of cues) {
    assert.ok(c.end > c.start);
    assert.ok(c.end - c.start <= preset.maxDur + 1e-6);
    for (const line of c.lines) assert.ok(line.length <= preset.maxChars + 12, line);
  }
}
assert.equal(srtTime(3661.5), '01:01:01,500');
assert.match(toSrt(toCues(segs, LONG_FORM)), /^1\n00:00:00,000 --> /);
assert.match(toAss(toCues(segs, SHORTS)), /PlayResY: 1920/);
assert.match(compactTranscript(segs), /^\[0:00\] /);

const ch = validChapters(
  [{ at: 5, label: 'Drop in' }, { at: 8, label: 'too close' }, { at: 120, label: 'Bridge' }, { at: 400, label: 'Boss' }, { at: 9999, label: 'past end' }],
  600,
);
assert.deepEqual(ch.map((c) => c.at), [0, 120, 400]);
assert.deepEqual(validChapters([{ at: 0, label: 'a' }, { at: 50, label: 'b' }], 600), [], 'fewer than 3 = none');
assert.equal(clock(3725), '1:02:05');

const tags = mergeTags(['MW4', 'call of duty', '#Gaming'], ['call of duty', 'agentbu']);
assert.deepEqual(tags, ['call of duty', 'agentbu', 'mw4', 'gaming']);
assert.equal(cleanTitle('Clutch 1v3', true), 'Clutch 1v3 #Shorts');
assert.ok(cleanTitle('x'.repeat(200), false).length <= 100);

const d = composeDescription(
  { title: 't', hook: 'Hook line', summary: 'Summary', chapters: [], tags: [], hashtags: ['CallOfDuty', 'MW4'] },
  'Follow me on Twitch',
  ch,
);
assert.ok(d.startsWith('Hook line\n\nFollow me on Twitch'));
assert.match(d, /CHAPTERS\n0:00 Drop in\n2:00 Bridge/);
assert.ok(d.trimEnd().endsWith('#CallOfDuty #MW4'));
console.log('AI OK');
