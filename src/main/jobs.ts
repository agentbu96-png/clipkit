import type { JobKind, Progress } from '../shared/types';

type Emit = (p: Omit<Progress, 'kind'>) => void;

let current: { kind: JobKind; ctrl: AbortController } | null = null;

/**
 * Runs one heavy job at a time (video work saturates the disk/CPU, so
 * parallel jobs would just slow each other down). Progress is throttled
 * to ~20 updates/sec so the UI stays smooth on huge files.
 */
export async function runJob<T>(
  kind: JobKind,
  send: (p: Progress) => void,
  work: (emit: Emit, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (current) throw new Error('ClipKit is already working on something. Wait for it to finish or cancel it.');
  const ctrl = new AbortController();
  current = { kind, ctrl };

  let last = 0;
  let lastStage = '';
  const emit: Emit = (p) => {
    const now = Date.now();
    if (p.stage === lastStage && now - last < 50 && p.ratio < 1) return;
    last = now;
    lastStage = p.stage;
    send({ kind, ...p });
  };

  try {
    return await work(emit, ctrl.signal);
  } finally {
    current = null;
  }
}

export function cancelJob() {
  current?.ctrl.abort();
}

export const busy = () => current !== null;
