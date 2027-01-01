// Pure word rules (no Electron): decides which spoken words get a beep.
import type { BleepHit, BleepLevel, BleepRules, Word } from '../../shared/types';

const STRONG = [
  /fuck|fuk(?!u)/,
  /shit(?!ak|tim)/,
  /bitch/,
  /assholes?$/,
  /^cunts?$/,
  /^dick(s|ed|heads?)?$/,
  /cocksuck/,
  /^puss(y|ies)$/,
  /^whores?$/,
  /^sluts?(ty)?$/,
  /^twats?$/,
  /^wank(er|ers|ing)?$/,
  /^tit(s|ties|ty)$/,
  /^jizz/,
  /^nigg(a|as|az|er|ers|uh|uhs)$/,
  /^fag(s|got|gots)?$/,
  /^retard(s|ed)?$/,
  /^(f|sh?|b)\*+[a-z]*$/, // speech models sometimes censor: "f***"
];
const MILD = [
  /^(god)?dam(n|ned|nit|mit)$/,
  /^hell$/,
  /^crap(s|py)?$/,
  /^(dumb|jack|bad|fat|smart|punk)?ass(es)?$/,
  /^piss(ed|es|ing)?$/,
  /^bastards?$/,
  /^cocks?$/,
  /^pricks?$/,
];

// Words that are often a misheard cuss word, but only in these spots.
const SOUNDS_LIKE = /^(frick|fricks|fricken|frickin|fricking|fudge|fug|fugging|effing)$/;
const AFTER_THE = /^(duck|buck|fox|folk|fork|luck|truck|f|frig)$/;
const AFTER_HOLY = /^(sheet|ship|shift|sh|chip|shoot)$/;

export const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9*]/g, '');

export function levelOf(raw: string): 'strong' | 'mild' | null {
  const w = norm(raw);
  if (!w) return null;
  if (STRONG.some((r) => r.test(w))) return 'strong';
  if (MILD.some((r) => r.test(w))) return 'mild';
  return null;
}

function soundsLike(words: Word[], i: number): boolean {
  const w = norm(words[i].text);
  const p1 = norm(words[i - 1]?.text ?? '');
  const p2 = norm(words[i - 2]?.text ?? '');
  if (SOUNDS_LIKE.test(w)) return true;
  if (p1 === 'the' && /^(what|who|where|why|how)$/.test(p2) && AFTER_THE.test(w)) return true;
  if (p1 === 'the' && p2 === 'shut' && norm(words[i + 1]?.text ?? '') === 'up') return true;
  if ((p1 === 'holy' || p1 === 'bull') && AFTER_HOLY.test(w)) return true;
  return false;
}

/** The listening model marks where a word starts well, but cuts its tail short. */
const LEAD = 0.08;
const TAIL = 0.2;
const GAP = 0.04; // the next word really begins a touch before its mark

function span(words: Word[], a: number, b: number): { start: number; end: number } {
  const next = words[b + 1]?.start ?? Infinity;
  const start = Math.max(0, words[a].start - LEAD);
  const end = Math.max(words[a].start + 0.15, Math.min(words[b].end + TAIL, next - GAP));
  return { start, end };
}

export function findBadWords(words: Word[], extra: string[] = []): BleepHit[] {
  const phrases = extra.map((p) => p.split(/\s+/).map(norm).filter(Boolean)).filter((p) => p.length);
  const hits: BleepHit[] = [];
  const add = (a: number, b: number, level: BleepLevel, word: string) => {
    hits.push({
      id: hits.length,
      word,
      level,
      ...span(words, a, b),
      context: words.slice(Math.max(0, a - 4), b + 5).map((w) => w.text).join(' '),
    });
  };
  for (let i = 0; i < words.length; i++) {
    const phrase = phrases.find((p) => p.every((t, k) => norm(words[i + k]?.text ?? '') === t));
    if (phrase) {
      add(i, i + phrase.length - 1, 'custom', phrase.join(' '));
      i += phrase.length - 1;
      continue;
    }
    const level = levelOf(words[i].text);
    if (level) {
      const split = i > 0 && norm(words[i - 1].text) === 'mother' && /^fuck/.test(norm(words[i].text));
      add(split ? i - 1 : i, i, level, split ? `mother${norm(words[i].text)}` : norm(words[i].text));
    } else if (soundsLike(words, i)) add(i, i, 'unsure', norm(words[i].text));
  }
  return hits;
}

/** Hides bad words in on-screen text and captions: "f***". */
export function maskText(text: string, rules: BleepRules): string {
  const skip = new Set(rules.skip);
  const star = (w: string) => w.replace(/[a-z0-9]+/i, (m) => m[0] + '*'.repeat(Math.max(2, m.length - 1)));
  let out = text.replace(/[A-Za-z0-9'’*-]+/g, (w) => {
    const l = levelOf(w);
    return (l === 'strong' || (l === 'mild' && rules.mild)) && !skip.has(norm(w)) ? star(w) : w;
  });
  for (const p of rules.extra) {
    const body = p.trim().split(/\s+/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    if (!body || skip.has(p.trim().split(/\s+/).map(norm).join(' '))) continue;
    out = out.replace(new RegExp(`(?<![\\w])${body}(?![\\w])`, 'gi'), (m) => m.split(/\s+/).map(star).join(' '));
  }
  return out;
}
