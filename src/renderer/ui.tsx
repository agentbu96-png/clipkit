import type { ReactNode } from 'react';

export const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + `:${String(r).padStart(2, '0')}`;
};

export const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

export const resLabel = (w: number, h: number) => {
  const p = Math.min(w, h);
  if (p >= 2100) return '4K';
  if (p >= 1400) return '1440p';
  if (p >= 1000) return '1080p';
  if (p >= 700) return '720p';
  return `${p}p`;
};

/** Strips Electron's "Error invoking remote method 'x': Error:" prefix. */
export const cleanError = (e: unknown) =>
  String((e as Error)?.message ?? e)
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '');

export function Segmented<T extends string | number>(props: {
  value: T;
  options: Array<{ value: T; label: ReactNode }>;
  onChange: (v: T) => void;
  label: string;
  size?: 'lg';
}) {
  return (
    <div className={`seg ${props.size === 'lg' ? 'seg-lg' : ''}`} role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === props.value}
          className={o.value === props.value ? 'on' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle(props: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="toggle">
      <span className="toggle-text">
        <span>{props.label}</span>
        {props.hint && <small>{props.hint}</small>}
      </span>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  );
}

export function Stepper(props: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  const set = (v: number) => props.onChange(Math.min(props.max, Math.max(props.min, Math.round(v) || props.min)));
  return (
    <div className="stepper" aria-label={props.label}>
      <button aria-label="Fewer" onClick={() => set(props.value - 1)} disabled={props.value <= props.min}>
        <svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 12h14" /></svg>
      </button>
      <input
        inputMode="numeric"
        value={props.value}
        aria-label={props.label}
        onChange={(e) => set(Number(e.target.value.replace(/\D/g, '')))}
        onFocus={(e) => e.target.select()}
      />
      <button aria-label="More" onClick={() => set(props.value + 1)} disabled={props.value >= props.max}>
        <svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </div>
  );
}
