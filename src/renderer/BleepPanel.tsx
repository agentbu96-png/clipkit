import { useEffect, useMemo, useRef, useState } from 'react';
import type { BleepHit, BleepRules, BleepSound, Settings, VideoInfo } from '../shared/types';
import { clock, cleanError, Segmented, Toggle } from './ui';

const ck = () => window.clipkit;

/** "fucking" → "f*cking": readable, but fine to have on screen around family. */
const soften = (w: string) => w.replace(/[a-z0-9]+/g, (t) => (t.length > 2 ? t[0] + '*' + t.slice(2) : t));

interface Group {
  key: string;
  word: string;
  level: BleepHit['level'];
  hits: BleepHit[];
}

export function BleepPanel(props: {
  video: VideoInfo; // always the original
  clean: VideoInfo | null;
  settings: Settings;
  save: (p: Partial<Settings>) => void;
  hits: BleepHit[] | null;
  setHits: (h: BleepHit[] | null) => void;
  busy: boolean;
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  onClean: (v: VideoInfo | null) => void;
  onNext: () => void;
}) {
  const { video, settings, save, hits, clean } = props;
  const rules = settings.bleepRules;
  const setRules = (p: Partial<BleepRules>) => save({ bleepRules: { ...rules, ...p } });
  const [extra, setExtra] = useState(rules.extra.join(', '));
  const [open, setOpen] = useState<string | null>(null);
  // Single moments flipped away from their word's setting.
  const [flipped, setFlipped] = useState<Set<number>>(new Set());
  const [playing, setPlaying] = useState<number | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => audio.current?.pause(), []);

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const h of hits ?? []) {
      const key = `${h.level === 'unsure' ? '?' : ''}${h.word}`;
      const g = map.get(key) ?? { key, word: h.word, level: h.level, hits: [] };
      g.hits.push(h);
      map.set(key, g);
    }
    const rank = { custom: 0, strong: 0, mild: 1, unsure: 2 };
    return [...map.values()].sort((a, b) => rank[a.level] - rank[b.level] || b.hits.length - a.hits.length);
  }, [hits]);

  const groupOn = (h: { word: string; level: BleepHit['level'] }) =>
    h.level !== 'unsure' && !rules.skip.includes(h.word) && (h.level !== 'mild' || rules.mild);
  const isOn = (h: BleepHit) => groupOn(h) !== flipped.has(h.id);
  const chosen = (hits ?? []).filter(isOn);

  const flip = (ids: number[], on: boolean) =>
    setFlipped((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const toggleGroup = (g: Group) => {
    const ids = g.hits.map((h) => h.id);
    const turnOn = !g.hits.every(isOn);
    if (g.level === 'unsure' || g.level === 'mild') return flip(ids, turnOn !== groupOn(g));
    // Strong and custom words: remember the choice for the next video.
    flip(ids, false);
    setRules({ skip: turnOn ? rules.skip.filter((w) => w !== g.word) : [...new Set([...rules.skip, g.word])] });
  };

  const find = async () => {
    const list = extra.split(',').map((t) => t.trim()).filter(Boolean);
    setRules({ extra: list });
    const r = await props.run(() => ck().findBadWords(video.path, list));
    if (!r) return;
    setFlipped(new Set());
    setOpen(null);
    if (clean) props.onClean(null);
    props.setHits(r);
  };

  const apply = async () => {
    const spans = chosen.map(({ start, end }) => ({ start, end }));
    const r = await props.run(() => ck().bleep(video.path, spans, settings.bleepSound));
    if (r) props.onClean(r);
  };

  const play = async (h: BleepHit) => {
    audio.current?.pause();
    if (playing === h.id) return setPlaying(null);
    setPlaying(h.id);
    setPlayError(null);
    try {
      const a = new Audio(await ck().soundBite(video.path, h));
      audio.current = a;
      a.onended = () => setPlaying((p) => (p === h.id ? null : p));
      await a.play();
    } catch (e) {
      setPlaying(null);
      setPlayError(cleanError(e));
    }
  };

  const unsure = groups.filter((g) => g.level === 'unsure').reduce((n, g) => n + g.hits.length, 0);

  if (!video.hasAudio) return <p className="fineprint">This video has no sound, so there is nothing to beep.</p>;

  return (
    <div className="grid-2">
      <div className="control">
        <label className="field-label">Cover bad words with</label>
        <Segmented<BleepSound>
          label="Cover bad words with"
          value={settings.bleepSound}
          onChange={(v) => save({ bleepSound: v })}
          options={[
            { value: 'beep', label: 'A beep' },
            { value: 'mute', label: 'Silence' },
          ]}
        />
        <Toggle
          checked={rules.mild}
          onChange={(v) => setRules({ mild: v })}
          label="Mild words too"
          hint="Also covers words like damn, hell, ass and crap."
        />
        <label className="field-label" htmlFor="extra">
          Your own words
        </label>
        <input
          id="extra"
          className="input"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          placeholder="Names or phrases, split by commas"
        />
        <button className={`btn btn-lg btn-block ${hits ? 'btn-quiet' : 'btn-primary'}`} onClick={find} disabled={props.busy}>
          {hits ? 'Check again' : 'Find bad words'}
        </button>
        <p className="fineprint">
          {hits
            ? 'Checking again is quick. ClipKit remembers what it heard.'
            : 'Listens to the whole video on this computer. Long videos take a while, so overnight is a good time. The first time, it also downloads a 660 MB listening model.'}
        </p>
      </div>

      <div>
        {clean ? (
          <div className="result">
            <div className="result-head">
              <h3>Clean video ready</h3>
              <div className="row-gap">
                <button className="btn btn-quiet" onClick={() => void ck().reveal(clean.path)}>
                  Show in folder
                </button>
                <button className="btn btn-primary" onClick={props.onNext}>
                  Split it
                </button>
              </div>
            </div>
            <p className="bleep-note">
              Split, Shorts and Upload now use the clean video. Your original is untouched. Give it a quick listen before you post.
            </p>
            <button className="link" onClick={() => props.onClean(null)} disabled={props.busy}>
              Use the original instead
            </button>
          </div>
        ) : hits && !hits.length ? (
          <div className="explainer">
            <h3>No bad words found</h3>
            <p className="bleep-note">Loud game sound can hide a word, so give it a quick listen to be sure.</p>
          </div>
        ) : hits ? (
          <div className="result">
            <div className="result-head">
              <h3>{chosen.length === 1 ? '1 beep' : `${chosen.length} beeps`}</h3>
              <button className="btn btn-primary" onClick={apply} disabled={props.busy || !chosen.length}>
                Make clean video
              </button>
            </div>
            {unsure > 0 && (
              <p className="bleep-note">
                {unsure === 1 ? '1 spot was' : `${unsure} spots were`} hard to hear. Play {unsure === 1 ? 'it' : 'them'} and pick.
              </p>
            )}
            {playError && <p className="bleep-note">{playError}</p>}
            <ul className="bleeps">
              {groups.map((g) => {
                const on = g.hits.filter(isOn).length;
                const isOpen = open === g.key;
                return (
                  <li key={g.key} className={isOpen ? 'q-open' : ''}>
                    <div className="bleep-row">
                      <Check on={on > 0} part={on > 0 && on < g.hits.length} onClick={() => toggleGroup(g)} label={`Beep ${soften(g.word)}`} />
                      <button className="bleep-open" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : g.key)}>
                        <span>{soften(g.word)}</span>
                        {g.level === 'unsure' && <em>Not sure</em>}
                        {g.level === 'mild' && <em>Mild</em>}
                        <span className="file-sub">{g.hits.length}×</span>
                        <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" /></svg>
                      </button>
                    </div>
                    {isOpen && (
                      <ul className="bleep-hits">
                        {g.hits.map((h) => (
                          <li key={h.id}>
                            <Check on={isOn(h)} onClick={() => flip([h.id], !flipped.has(h.id))} label={`Beep at ${clock(h.start)}`} />
                            <button className="bleep-play" onClick={() => void play(h)} aria-label={`Play ${clock(h.start)}`}>
                              <svg viewBox="0 0 24 24" width="14" height="14">
                                <path d={playing === h.id ? 'M7 5v14M17 5v14' : 'M7 4l13 8-13 8z'} />
                              </svg>
                              {clock(h.start)}
                            </button>
                            <span className="bleep-ctx" title={h.context}>{h.context}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="explainer">
            <h3>How bleeping works</h3>
            <ol>
              <li>ClipKit writes down every word and when it was said.</li>
              <li>You see the bad ones, play any of them, and turn beeps on or off.</li>
              <li>It saves a clean copy next to your video. The picture stays full quality.</li>
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}

function Check(props: { on: boolean; part?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      role="checkbox"
      aria-checked={props.part ? 'mixed' : props.on}
      aria-label={props.label}
      className={`box ${props.on ? 'on' : ''}`}
      onClick={props.onClick}
    >
      {props.on && <svg viewBox="0 0 24 24" width="12" height="12"><path d={props.part ? 'M5 12h14' : 'M5 12.5l4.5 4.5L19 7.5'} /></svg>}
    </button>
  );
}
