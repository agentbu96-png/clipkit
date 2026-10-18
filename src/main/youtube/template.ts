// Pure text helpers for series titles and descriptions (no Electron).

export const partTitle = (series: string, i: number, n: number) => `${series} | Pt ${i} of ${n}`;
export const shortTitle = (series: string, i: number) => `${series} — Best Moment ${i} #Shorts`;

export interface LinkTarget {
  label: string;
  url?: string;
}

export function linksBlock(parts: LinkTarget[], current: number | null, playlistUrl?: string): string {
  if (!parts.some((p) => p.url)) return '';
  const lines = parts.map((p, i) => {
    const here = current === i ? '  ← you are here' : '';
    return `▶ ${p.label}: ${p.url ?? 'coming soon'}${here}`;
  });
  const head = 'WATCH ALL PARTS';
  const tail = playlistUrl ? `\nFull playlist: ${playlistUrl}` : '';
  return `${head}\n${lines.join('\n')}${tail}`;
}

export interface FillContext {
  series: string;
  part?: number;
  total?: number;
  links?: string;
  next?: string;
}

/**
 * Fills {series} {part} {total} {links} {next} in the user's template.
 * A line is dropped when any placeholder on it has no value (so a Short
 * never shows "Part  of "), and runs of blank lines are collapsed.
 */
export function fill(template: string, c: FillContext): string {
  const values: Record<string, string> = {
    series: c.series,
    part: c.part ? String(c.part) : '',
    total: c.total ? String(c.total) : '',
    links: c.links ?? '',
    next: c.next ? `Next part: ${c.next}` : '',
  };
  const out = template
    .split('\n')
    .map((line) => {
      const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in values);
      if (keys.some((k) => !values[k])) return null;
      return line.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? values[k] : m));
    })
    .filter((l): l is string => l !== null)
    .join('\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
