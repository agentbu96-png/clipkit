import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Account,
  BleepHit,
  Privacy,
  Progress,
  PublishResult,
  Settings,
  ShortsResult,
  ShortStyle,
  SplitResult,
  VideoInfo,
  WriteItem,
  WrittenMeta,
} from '../shared/types';
import { BleepPanel } from './BleepPanel';
import { clock, cleanError, gb, resLabel, Segmented, Stepper, Toggle } from './ui';

type Tab = 'bleep' | 'split' | 'shorts' | 'upload';
const ck = () => window.clipkit;

const prettySeries = (file: string) => {
  const base = file.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (base !== base.toUpperCase()) return base;
  // ALL CAPS file names read as shouting in a title; keep game codes like MW4 or 2K.
  return base
    .toLowerCase()
    .split(' ')
    .map((w) => {
      if (/^\d+(st|nd|rd|th)$/.test(w)) return w;
      if (/\d/.test(w) || /^(cod|nba|nfl|gta|fps|rpg|pc|ps5|ii|iii|iv)$/.test(w)) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
};

/** Made by the Bleep tool, now or in an earlier session. */
const isCleanFile = (name: string) => / \(Clean\)( \(\d+\))?\.\w+$/.test(name);

export function App() {
  const [original, setOriginal] = useState<VideoInfo | null>(null);
  const [clean, setClean] = useState<VideoInfo | null>(null);
  const [hits, setHits] = useState<BleepHit[] | null>(null);
  // Every tool after Bleep works on the clean copy once there is one.
  const video = clean ?? original;
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>('split');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [account, setAccount] = useState<Account>({ signedIn: false });
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    void ck().updateReady().then(setUpdateReady);
    return ck().onUpdate((u) => setUpdateReady(u.ready));
  }, []);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [parts, setParts] = useState(4);
  const [split, setSplit] = useState<SplitResult | null>(null);
  const [shorts, setShorts] = useState<ShortsResult | null>(null);
  const [published, setPublished] = useState<PublishResult | null>(null);

  useEffect(() => {
    void ck().getSettings().then(setSettings);
    void ck().account().then(setAccount);
    return ck().onProgress(setProgress);
  }, []);

  const save = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    void ck().saveSettings(patch);
  }, []);

  const load = useCallback(async (info: VideoInfo | null) => {
    if (!info) return;
    setOriginal(info);
    setClean(null);
    setHits(null);
    setSplit(null);
    setShorts(null);
    setPublished(null);
    setError(null);
    setThumbs([]);
    setTab('split');
    // Default to ~30 minute parts, the sweet spot for long gameplay.
    setParts(Math.min(20, Math.max(2, Math.round(info.duration / 1800))));
    ck().thumbs(info.path, 16).then(setThumbs).catch(() => undefined);
  }, []);

  const pick = async () => {
    try {
      await load(await ck().pickVideo());
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    try {
      await load(await ck().probe(ck().pathForFile(f)));
    } catch (err) {
      setError(cleanError(err));
    }
  };

  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await fn();
    } catch (e) {
      const msg = cleanError(e);
      if (msg !== 'Cancelled') setError(msg);
    } finally {
      setProgress(null);
    }
  };

  const doSplit = async () => {
    if (!video || !settings) return;
    const r = await run(() => ck().split({ input: video.path, parts, smart: settings.smart, smartWindow: 90 }));
    if (r) setSplit(r);
  };

  const doShorts = async () => {
    if (!video || !settings) return;
    const r = await run(() =>
      ck().shorts({
        input: video.path,
        count: settings.shortCount,
        length: settings.shortLength,
        style: settings.shortStyle,
        captions: settings.shortCaptions && video.hasAudio,
        mask: isCleanFile(video.name),
      }),
    );
    if (r) setShorts(r);
  };

  // Parts and Shorts made from the other version no longer match, so drop them.
  const swapClean = (v: VideoInfo | null) => {
    setClean(v);
    setSplit(null);
    setShorts(null);
    setPublished(null);
  };

  const busy = progress !== null;

  return (
    <div
      className={`app ${dragging ? 'is-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.relatedTarget) setDragging(false);
      }}
      onDrop={busy ? (e) => e.preventDefault() : onDrop}
    >
      <header className="titlebar">
        <div className="brand">
          <Logo />
          <span>ClipKit</span>
        </div>
        <div className="titlebar-right">
          {updateReady && (
            <button className="update-pill" onClick={() => void ck().restartToUpdate()} disabled={busy}>
              Restart to update
            </button>
          )}
          <AccountChip account={account} setAccount={setAccount} setError={setError} />
        </div>
      </header>

      {!video || !original ? (
        <Empty onPick={pick} />
      ) : (
        <main className="work">
          <section className="file">
            <div className="file-meta">
              <h1 title={video.name}>{original.name.replace(/\.[^.]+$/, '')}</h1>
              <p>
                <span>{clock(video.duration)}</span>
                <span>{resLabel(video.width, video.height)}</span>
                {video.fps > 0 && <span>{Math.round(video.fps)} fps</span>}
                <span>{gb(video.size)}</span>
                {clean && <span className="clean-tag">Bad words beeped</span>}
              </p>
            </div>
            <button className="btn btn-quiet" onClick={pick} disabled={busy}>
              Change video
            </button>
          </section>

          <Timeline
            video={video}
            thumbs={thumbs}
            tab={tab}
            parts={parts}
            split={split}
            shorts={shorts}
            hits={hits}
          />

          <nav className="tabs">
            <Segmented<Tab>
              label="Tool"
              size="lg"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'bleep', label: 'Bleep' },
                { value: 'split', label: 'Split' },
                { value: 'shorts', label: 'Shorts' },
                {
                  value: 'upload',
                  label: (
                    <>
                      Upload
                      {(split || shorts) && <i className="badge">{(split?.parts.length ?? 0) + (shorts?.shorts.length ?? 0)}</i>}
                    </>
                  ),
                },
              ]}
            />
          </nav>

          <div className="panel" key={tab}>
            {settings && tab === 'bleep' && (
              <BleepPanel
                key={original.path}
                video={original}
                clean={clean}
                settings={settings}
                save={save}
                hits={hits}
                setHits={setHits}
                busy={busy}
                run={run}
                onClean={swapClean}
                onNext={() => setTab('split')}
              />
            )}
            {settings && tab === 'split' && (
              <SplitPanel
                video={video}
                parts={parts}
                setParts={setParts}
                smart={settings.smart}
                setSmart={(v) => save({ smart: v })}
                result={split}
                busy={busy}
                onSplit={doSplit}
                onNext={() => setTab('upload')}
              />
            )}
            {settings && tab === 'shorts' && (
              <ShortsPanel
                settings={settings}
                save={save}
                video={video}
                result={shorts}
                busy={busy}
                onMake={doShorts}
                onNext={() => setTab('upload')}
              />
            )}
            {settings && tab === 'upload' && (
              <UploadPanel
                name={original.name}
                video={video}
                settings={settings}
                save={save}
                account={account}
                setAccount={setAccount}
                split={split}
                shorts={shorts}
                busy={busy}
                published={published}
                setPublished={setPublished}
                run={run}
                goSplit={() => setTab('split')}
              />
            )}
          </div>
        </main>
      )}

      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setError(null)}>
            <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      )}

      {progress && <ProgressDock p={progress} />}

      {dragging && (
        <div className="drop-veil">
          <p>Drop to open</p>
        </div>
      )}
    </div>
  );
}

function Logo() {
  // Two halves of a frame, slightly apart: a cut.
  return (
    <svg className="logo" viewBox="0 0 28 28" width="22" height="22" aria-hidden>
      <rect x="2" y="6" width="11" height="16" rx="3.5" />
      <rect x="15" y="6" width="11" height="16" rx="3.5" />
    </svg>
  );
}

function Empty({ onPick }: { onPick: () => void }) {
  return (
    <main className="empty">
      <div className="empty-art" aria-hidden>
        <div className="strip">
          {Array.from({ length: 7 }).map((_, i) => (
            <span key={i} />
          ))}
        </div>
        <div className="cutline" />
      </div>
      <h1>Drop a video here</h1>
      <p>Beep out bad words, split it into parts, pull out the best moments as Shorts, and post it all to YouTube.</p>
      <button className="btn btn-primary btn-lg" onClick={onPick}>
        Choose video
      </button>
      <small>Your video never leaves this computer until you upload it.</small>
    </main>
  );
}

function Timeline(props: {
  video: VideoInfo;
  thumbs: string[];
  tab: Tab;
  parts: number;
  split: SplitResult | null;
  shorts: ShortsResult | null;
  hits: BleepHit[] | null;
}) {
  const { video, thumbs, tab, parts, split, shorts, hits } = props;
  const D = video.duration;

  const cuts = useMemo(() => {
    if (split && split.parts.length === parts) {
      let acc = 0;
      return split.parts.slice(0, -1).map((p) => (acc += p.duration));
    }
    return Array.from({ length: parts - 1 }, (_, i) => (D / parts) * (i + 1));
  }, [split, parts, D]);

  const showCuts = tab === 'split' || tab === 'upload';
  const showShorts = (tab === 'shorts' || tab === 'upload') && shorts;

  return (
    <section className="timeline" aria-label="Video timeline">
      <div className="film">
        {(thumbs.length ? thumbs : Array.from({ length: 16 }, () => '')).map((t, i) =>
          t ? <img key={i} src={t} alt="" draggable={false} /> : <span key={i} className="film-ph" />,
        )}
        {showCuts &&
          cuts.map((c, i) => (
            <div key={`c${i}`} className="cut" style={{ left: `${(c / D) * 100}%` }}>
              <span>{clock(c)}</span>
            </div>
          ))}
        {showCuts && parts <= 24 &&
          [0, ...cuts].map((start, i) => {
            const end = cuts[i] ?? D;
            return (
              <div key={`p${i}`} className="part-label" style={{ left: `${(start / D) * 100}%`, width: `${((end - start) / D) * 100}%` }}>
                Pt {i + 1}
              </div>
            );
          })}
        {tab === 'bleep' &&
          hits?.filter((h) => h.level === 'strong' || h.level === 'custom').slice(0, 1500).map((h) => (
            <i key={`b${h.id}`} className="beep-mark" style={{ left: `${(h.start / D) * 100}%` }} />
          ))}
        {showShorts &&
          shorts!.shorts.map((s) => (
            <div
              key={`s${s.index}`}
              className="moment"
              style={{ left: `${(s.start / D) * 100}%`, width: `max(4px, ${(s.duration / D) * 100}%)` }}
              title={`Short ${s.index} at ${clock(s.start)}`}
            />
          ))}
      </div>
      <div className="ruler">
        <span>0:00</span>
        <span>{clock(D / 2)}</span>
        <span>{clock(D)}</span>
      </div>
    </section>
  );
}

function ResultList(props: {
  title: string;
  folder: string;
  items: Array<{ key: string; name: string; sub: string }>;
  onNext: () => void;
  nextLabel: string;
}) {
  return (
    <div className="result">
      <div className="result-head">
        <h3>{props.title}</h3>
        <div className="row-gap">
          <button className="btn btn-quiet" onClick={() => void ck().reveal(props.folder)}>
            Show in folder
          </button>
          <button className="btn btn-primary" onClick={props.onNext}>
            {props.nextLabel}
          </button>
        </div>
      </div>
      <ul className="files">
        {props.items.map((it) => (
          <li key={it.key}>
            <span className="file-name">{it.name}</span>
            <span className="file-sub">{it.sub}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SplitPanel(props: {
  video: VideoInfo;
  parts: number;
  setParts: (n: number) => void;
  smart: boolean;
  setSmart: (v: boolean) => void;
  result: SplitResult | null;
  busy: boolean;
  onSplit: () => void;
  onNext: () => void;
}) {
  const { video, parts } = props;
  const each = video.duration / parts;
  return (
    <div className="grid-2">
      <div className="control">
        <label className="field-label">Number of parts</label>
        <div className="parts-row">
          <Stepper value={parts} min={2} max={100} onChange={props.setParts} label="Number of parts" />
          <div className="parts-meta">
            <strong>{clock(each)}</strong>
            <span>each part</span>
          </div>
        </div>
        <input
          type="range"
          className="range"
          min={2}
          max={Math.max(2, Math.min(24, Math.floor(video.duration / 60)))}
          value={Math.min(parts, 24)}
          onChange={(e) => props.setParts(Number(e.target.value))}
          aria-label="Number of parts"
        />
        <Toggle
          checked={props.smart}
          onChange={props.setSmart}
          label="Cut at quiet moments"
          hint="Moves each cut to a nearby pause so nobody gets cut off mid-sentence."
        />
        <button className="btn btn-primary btn-lg btn-block" onClick={props.onSplit} disabled={props.busy}>
          Split into {parts} parts
        </button>
        <p className="fineprint">Full quality. Nothing is re-encoded, so it's fast and lossless.</p>
      </div>
      <div>
        {props.result ? (
          <ResultList
            title={`${props.result.parts.length} parts ready`}
            folder={props.result.folder}
            onNext={props.onNext}
            nextLabel="Upload parts"
            items={props.result.parts.map((p) => ({ key: p.path, name: p.name, sub: `${clock(p.duration)}  ${gb(p.size)}` }))}
          />
        ) : (
          <Explainer
            title="How splitting works"
            lines={[
              'ClipKit copies your video into equal parts without touching the picture or sound.',
              'A new folder appears next to your video with Pt 1, Pt 2, and so on.',
              'Parts can be off by a second or two. That is how lossless cutting works.',
            ]}
          />
        )}
      </div>
    </div>
  );
}

function ShortsPanel(props: {
  settings: Settings;
  save: (p: Partial<Settings>) => void;
  video: VideoInfo;
  result: ShortsResult | null;
  busy: boolean;
  onMake: () => void;
  onNext: () => void;
}) {
  const { settings: s, save } = props;
  return (
    <div className="grid-2">
      <div className="control">
        <label className="field-label">How many Shorts</label>
        <Segmented<number>
          label="How many Shorts"
          value={s.shortCount}
          onChange={(v) => save({ shortCount: v })}
          options={[3, 5, 8, 10].map((n) => ({ value: n, label: String(n) }))}
        />
        <label className="field-label">Length</label>
        <Segmented<number>
          label="Length"
          value={s.shortLength}
          onChange={(v) => save({ shortLength: v })}
          options={[15, 30, 45, 60].map((n) => ({ value: n, label: `${n}s` }))}
        />
        <label className="field-label">Look</label>
        <div className="looks" role="radiogroup" aria-label="Look">
          {(
            [
              { v: 'blur', name: 'Full frame', hint: 'Whole picture, blurred fill' },
              { v: 'crop', name: 'Zoomed in', hint: 'Fills the screen, trims sides' },
            ] as Array<{ v: ShortStyle; name: string; hint: string }>
          ).map((o) => (
            <button
              key={o.v}
              role="radio"
              aria-checked={s.shortStyle === o.v}
              className={`look ${s.shortStyle === o.v ? 'on' : ''}`}
              onClick={() => save({ shortStyle: o.v })}
            >
              <span className={`phone phone-${o.v}`} aria-hidden>
                <i />
              </span>
              <span className="look-text">
                <span>{o.name}</span>
                <small>{o.hint}</small>
              </span>
            </button>
          ))}
        </div>
        {props.video.hasAudio && (
          <Toggle
            checked={s.shortCaptions}
            onChange={(v) => save({ shortCaptions: v })}
            label="Add captions"
            hint="Big bold words on screen. Most people watch Shorts with the sound off."
          />
        )}
        <button className="btn btn-primary btn-lg btn-block" onClick={props.onMake} disabled={props.busy}>
          Make {s.shortCount} Shorts
        </button>
        <p className="fineprint">
          {props.video.hasAudio
            ? 'Finds the loudest, most exciting moments by listening to the audio.'
            : 'This video has no sound, so moments are spread out evenly.'}
        </p>
      </div>
      <div>
        {props.result ? (
          <ResultList
            title={`${props.result.shorts.length} Shorts ready`}
            folder={props.result.folder}
            onNext={props.onNext}
            nextLabel="Upload Shorts"
            items={props.result.shorts.map((x) => ({
              key: x.path,
              name: `Best moment ${x.index}`,
              sub: `starts at ${clock(x.start)}`,
            }))}
          />
        ) : (
          <Explainer
            title="How Shorts are picked"
            lines={[
              'ClipKit listens for spikes: big plays, reactions, hype.',
              'Each Short builds up for a few seconds, then hits the moment.',
              'Clips come out vertical, 1080 by 1920, ready for YouTube Shorts and TikTok.',
            ]}
          />
        )}
      </div>
    </div>
  );
}

function Explainer({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="explainer">
      <h3>{title}</h3>
      <ol>
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ol>
    </div>
  );
}

function AccountChip(props: { account: Account; setAccount: (a: Account) => void; setError: (e: string | null) => void }) {
  const [wait, setWait] = useState(false);
  const { account } = props;
  if (!account.signedIn) {
    return (
      <button
        className="chip"
        disabled={wait}
        onClick={async () => {
          setWait(true);
          try {
            props.setAccount(await ck().signIn());
          } catch (e) {
            props.setError(cleanError(e));
          } finally {
            setWait(false);
          }
        }}
      >
        <YouTubeMark />
        {wait ? 'Finish in your browser…' : 'Connect YouTube'}
      </button>
    );
  }
  return (
    <div className="chip chip-on">
      {account.channelThumb ? <img src={account.channelThumb} alt="" /> : <YouTubeMark />}
      <span>{account.channelTitle}</span>
      <button className="link" onClick={async () => props.setAccount(await ck().signOut())}>
        Sign out
      </button>
    </div>
  );
}

function YouTubeMark() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden className="yt">
      <rect x="2" y="5" width="20" height="14" rx="4" />
      <path d="M10 9l5 3-5 3z" className="yt-play" />
    </svg>
  );
}

function UploadPanel(props: {
  name: string; // the original file's name, for titles
  video: VideoInfo;
  settings: Settings;
  save: (p: Partial<Settings>) => void;
  account: Account;
  setAccount: (a: Account) => void;
  split: SplitResult | null;
  shorts: ShortsResult | null;
  busy: boolean;
  published: PublishResult | null;
  setPublished: (r: PublishResult | null) => void;
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  goSplit: () => void;
}) {
  const { video, settings, split, shorts } = props;
  const [series, setSeries] = useState(() => prettySeries(props.name));
  const [desc, setDesc] = useState(settings.descriptionTemplate);
  const [tags, setTags] = useState(settings.tags.join(', '));
  const [playlist, setPlaylist] = useState(true);
  const [kids, setKids] = useState(false);
  const [useParts, setUseParts] = useState(true);
  const [useShorts, setUseShorts] = useState(true);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [written, setWritten] = useState<Record<string, WrittenMeta>>({});
  const [aiReady, setAiReady] = useState(false);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const hasWritten = Object.keys(written).length > 0;

  useEffect(() => {
    void ck().aiReady().then(setAiReady);
  }, []);

  const partItems = useMemo(() => {
    const list = split?.parts ?? [{ path: video.path, index: 1 }];
    const n = list.length;
    return list.map((p) => ({ path: p.path, auto: n > 1 ? `${series} | Pt ${p.index} of ${n}` : series }));
  }, [split, series, video.path]);
  const shortItems = useMemo(
    () => (shorts?.shorts ?? []).map((s) => ({ path: s.path, auto: `${series} — Best Moment ${s.index} #Shorts` })),
    [shorts, series],
  );

  const titleOf = (it: { path: string; auto: string }) => titles[it.path] ?? it.auto;

  const writeItems = (): WriteItem[] => {
    const items: WriteItem[] = [];
    if (useParts) {
      if (split) {
        let at = 0;
        for (const p of split.parts) {
          items.push({ path: p.path, kind: 'part', part: p.index, total: split.parts.length, start: at, duration: p.duration });
          at += p.duration;
        }
      } else {
        items.push({ path: video.path, kind: 'full', start: 0, duration: video.duration });
      }
    }
    if (useShorts) {
      for (const sh of shorts?.shorts ?? []) items.push({ path: sh.path, kind: 'short', start: sh.start, duration: sh.duration });
    }
    return items;
  };

  const autoWrite = async () => {
    props.save({ descriptionTemplate: desc });
    const r = await props.run(() =>
      ck().autoWrite({
        source: video.path,
        series: series.trim() || prettySeries(props.name),
        items: writeItems(),
        captions: settings.uploadCaptions,
        mask: isCleanFile(video.name),
      }),
    );
    if (!r) return;
    const map: Record<string, WrittenMeta> = {};
    for (const m of r.items) map[m.path] = m;
    setWritten(map);
    setTitles((t) => {
      const next = { ...t };
      for (const m of r.items) next[m.path] = m.title;
      return next;
    });
  };

  const editWritten = (path: string, patch: Partial<WrittenMeta>) =>
    setWritten((w) => (w[path] ? { ...w, [path]: { ...w[path], ...patch } } : w));
  const count = (useParts ? partItems.length : 0) + (useShorts ? shortItems.length : 0);

  const insert = (token: string) => {
    const el = descRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const next = desc.slice(0, a) + token + desc.slice(b);
    setDesc(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  };

  const metaFor = (path: string) => {
    const w = written[path];
    return w ? { description: w.description, tags: w.tags, captions: w.captions } : {};
  };

  const publish = async () => {
    const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean);
    props.save({ descriptionTemplate: desc, tags: tagList });
    const r = await props.run(() =>
      ck().publish({
        series: series.trim() || prettySeries(props.name),
        description: desc,
        tags: tagList,
        privacy: settings.privacy,
        categoryId: settings.categoryId,
        madeForKids: kids,
        makePlaylist: playlist,
        captions: settings.uploadCaptions,
        parts: useParts ? partItems.map((p) => ({ path: p.path, title: titleOf(p), ...metaFor(p.path) })) : [],
        shorts: useShorts ? shortItems.map((s) => ({ path: s.path, title: titleOf(s), isShort: true, ...metaFor(s.path) })) : [],
      }),
    );
    if (r) props.setPublished(r);
  };

  if (props.published) {
    return (
      <div className="done">
        <div className="done-mark" aria-hidden>
          <svg viewBox="0 0 24 24" width="28" height="28"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </div>
        <h2>Posted to YouTube</h2>
        <p>
          {props.published.videos.length} videos are up as {settings.privacy}. Each part links to the others.
        </p>
        {props.published.warnings?.map((w) => (
          <p key={w} className="fineprint warn">
            {w}
          </p>
        ))}
        <div className="row-gap center">
          <button className="btn btn-primary" onClick={() => void ck().openUrl('https://studio.youtube.com')}>
            Open YouTube Studio
          </button>
          {props.published.playlistUrl && (
            <button className="btn btn-quiet" onClick={() => void ck().openUrl(props.published!.playlistUrl!)}>
              Open playlist
            </button>
          )}
        </div>
        <ul className="files files-links">
          {props.published.videos.map((v) => (
            <li key={v.id}>
              <span className="file-name">{v.title}</span>
              <button className="link" onClick={() => void ck().openUrl(v.url)}>
                {v.url.replace('https://', '')}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="grid-2 upload">
      <div className="control">
        {aiReady && (
          <div className={`magic ${hasWritten ? 'magic-done' : ''}`}>
            <div className="magic-text">
              <strong>{hasWritten ? 'Written for you' : 'Let ClipKit write it'}</strong>
              <small>
                {hasWritten
                  ? 'Titles, descriptions, tags and chapters are filled in. Open any video on the right to tweak it.'
                  : 'Listens to your video, then writes catchy titles, descriptions, tags and chapters.'}
              </small>
            </div>
            <button
              className={`btn ${hasWritten ? 'btn-quiet' : 'btn-magic'}`}
              onClick={() => (props.account.signedIn ? void autoWrite() : void ck().signIn().then(props.setAccount))}
              disabled={props.busy || count === 0}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z M19 15l.9 2.1 2.1.9-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
              </svg>
              {hasWritten ? 'Write again' : props.account.signedIn ? 'Write it for me' : 'Connect YouTube to start'}
            </button>
            <Toggle
              checked={settings.uploadCaptions}
              onChange={(v) => props.save({ uploadCaptions: v })}
              label="Add captions to the uploads"
              hint="Viewers can turn on subtitles. Also helps YouTube understand your video."
            />
          </div>
        )}

        <label className="field-label" htmlFor="series">
          Video name
        </label>
        <input id="series" className="input" value={series} onChange={(e) => setSeries(e.target.value)} />

        <div className="label-row">
          <label className="field-label" htmlFor="desc">
            {hasWritten ? 'Your links (added to every video)' : 'Description'}
          </label>
          <div className="tokens" aria-label="Insert">
            {[
              ['{links}', 'Links to all parts'],
              ['{next}', 'Next part'],
              ['{part}', 'Part number'],
            ].map(([t, l]) => (
              <button key={t} className="token" onClick={() => insert(t)} title={`Insert ${l.toLowerCase()}`}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <textarea
          id="desc"
          ref={descRef}
          className="input textarea"
          rows={7}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          onBlur={() => props.save({ descriptionTemplate: desc })}
          placeholder="Add your Twitch, Kick, socials…"
        />

        <label className="field-label" htmlFor="tags">
          Tags
        </label>
        <input
          id="tags"
          className="input"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="gaming, call of duty, live"
        />

        <label className="field-label">Who can see it</label>
        <Segmented<Privacy>
          label="Who can see it"
          value={settings.privacy}
          onChange={(v) => props.save({ privacy: v })}
          options={[
            { value: 'private', label: 'Only me' },
            { value: 'unlisted', label: 'Anyone with link' },
            { value: 'public', label: 'Everyone' },
          ]}
        />
        <Toggle checked={playlist} onChange={setPlaylist} label="Make a playlist of the parts" />
        <Toggle checked={kids} onChange={setKids} label="Made for kids" hint="YouTube requires an answer. Most gaming videos are not." />
      </div>

      <div className="control">
        <div className="queue">
          <QueueGroup
            title={split ? `${partItems.length} parts` : 'Full video'}
            on={useParts}
            setOn={setUseParts}
            items={partItems}
            titleOf={titleOf}
            setTitle={(p, t) => setTitles((x) => ({ ...x, [p]: t }))}
            written={written}
            edit={editWritten}
          />
          {shortItems.length > 0 && (
            <QueueGroup
              title={`${shortItems.length} Shorts`}
              on={useShorts}
              setOn={setUseShorts}
              items={shortItems}
              titleOf={titleOf}
              setTitle={(p, t) => setTitles((x) => ({ ...x, [p]: t }))}
              written={written}
              edit={editWritten}
            />
          )}
          {!split && (
            <p className="fineprint">
              Want parts instead?{' '}
              <button className="link" onClick={props.goSplit}>
                Split the video first
              </button>
            </p>
          )}
        </div>

        {props.account.signedIn ? (
          <button className="btn btn-primary btn-lg btn-block" onClick={publish} disabled={props.busy || count === 0}>
            Upload {count} {count === 1 ? 'video' : 'videos'}
          </button>
        ) : (
          <button
            className="btn btn-primary btn-lg btn-block"
            onClick={async () => {
              try {
                props.setAccount(await ck().signIn());
              } catch {
                /* shown by chip on retry */
              }
            }}
          >
            Connect YouTube to upload
          </button>
        )}
        <p className="fineprint">Uploads keep going even if your internet drops for a moment.</p>
      </div>
    </div>
  );
}

function QueueGroup(props: {
  title: string;
  on: boolean;
  setOn: (v: boolean) => void;
  items: Array<{ path: string; auto: string }>;
  titleOf: (it: { path: string; auto: string }) => string;
  setTitle: (path: string, t: string) => void;
  written: Record<string, WrittenMeta>;
  edit: (path: string, patch: Partial<WrittenMeta>) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className={`qgroup ${props.on ? '' : 'off'}`}>
      <label className="qhead">
        <input type="checkbox" checked={props.on} onChange={(e) => props.setOn(e.target.checked)} />
        <span className="check" aria-hidden />
        <span>{props.title}</span>
      </label>
      <ul>
        {props.items.map((it) => {
          const w = props.written[it.path];
          const isOpen = open === it.path;
          return (
            <li key={it.path} className={isOpen ? 'q-open' : ''}>
              <div className="qrow">
                <input
                  className="qtitle"
                  value={props.titleOf(it)}
                  maxLength={100}
                  disabled={!props.on}
                  onChange={(e) => props.setTitle(it.path, e.target.value)}
                  aria-label="Video title"
                />
                {w && (
                  <button
                    className="qmore"
                    aria-expanded={isOpen}
                    aria-label={isOpen ? 'Hide details' : 'Show description and tags'}
                    onClick={() => setOpen(isOpen ? null : it.path)}
                    disabled={!props.on}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" /></svg>
                  </button>
                )}
              </div>
              {w && isOpen && (
                <div className="qdetail">
                  <label className="field-label">Description</label>
                  <textarea
                    className="input textarea"
                    rows={9}
                    value={w.description}
                    onChange={(e) => props.edit(it.path, { description: e.target.value })}
                  />
                  <label className="field-label">Tags</label>
                  <input
                    className="input"
                    value={w.tags.join(', ')}
                    onChange={(e) =>
                      props.edit(it.path, { tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })
                    }
                  />
                  {w.pinnedComment && (
                    <p className="fineprint">
                      Pin this comment after it posts: <em>{w.pinnedComment}</em>
                    </p>
                  )}
                  {w.captions && <p className="fineprint">Captions ready ✓</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ProgressDock({ p }: { p: Progress }) {
  const pct = p.ratio >= 0 ? Math.round(p.ratio * 100) : null;
  return (
    <div className="dock" role="status" aria-live="polite">
      <div className="dock-row">
        <span className="dock-stage">{p.stage}</span>
        <span className="dock-pct">{pct !== null ? `${pct}%` : ''}</span>
        <button className="btn btn-quiet btn-sm" onClick={() => void ck().cancel()}>
          Cancel
        </button>
      </div>
      <div className={`bar ${pct === null ? 'bar-indet' : ''}`}>
        <i style={pct !== null ? { transform: `scaleX(${p.ratio})` } : undefined} />
      </div>
    </div>
  );
}
