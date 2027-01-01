// Real model, real video: node test/.out/bleep-e2e.js talk.mp4
// Finds the bad words, beeps them, then listens to the result to prove they're gone.
import { findBadWords } from '../src/main/ai/badwords';
import { listenForWords } from '../src/main/ai/words';
import { bleepVideo } from '../src/main/engine/bleep';
(async () => {
  const input = process.argv[2];
  const tally = (hs: Array<{ word: string; level: string }>) => {
    const m: Record<string, number> = {};
    for (const h of hs) m[`${h.level}:${h.word}`] = (m[`${h.level}:${h.word}`] ?? 0) + 1;
    return m;
  };
  let t = Date.now();
  const words = await listenForWords(input, () => {});
  const hits = findBadWords(words);
  console.log('listen', ((Date.now() - t) / 1000).toFixed(1) + 's', words.length, 'words', tally(hits));
  const strong = hits.filter((h) => h.level === 'strong');
  t = Date.now();
  const out = await bleepVideo(input, strong, 'beep', () => {});
  console.log('bleep', ((Date.now() - t) / 1000).toFixed(1) + 's', out.path, 'beeped', strong.reduce((n, h) => n + h.end - h.start, 0).toFixed(1) + 's');
  const after = await listenForWords(out.path, () => {});
  const left = findBadWords(after);
  console.log('after', after.length, 'words', tally(left));
  for (const h of left.filter((x) => x.level === 'strong').slice(0, 12)) console.log('  left', h.start.toFixed(1), h.context);
  console.log('mem', Math.round(process.memoryUsage().rss / 1e6) + ' MB');
})().catch((e) => { console.error(e); process.exit(1); });
