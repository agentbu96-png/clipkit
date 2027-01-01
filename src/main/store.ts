import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Settings } from '../shared/types';

const dir = () => {
  const d = app.getPath('userData');
  mkdirSync(d, { recursive: true });
  return d;
};

function atomicWrite(path: string, data: string | Buffer) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

export const DEFAULT_DESCRIPTION = `{series} — Part {part} of {total}
{next}

{links}

Thanks for watching! Like + subscribe for more.`;

const DEFAULTS: Settings = {
  descriptionTemplate: DEFAULT_DESCRIPTION,
  tags: [],
  privacy: 'private',
  categoryId: '20',
  smart: true,
  shortLength: 45,
  shortCount: 5,
  shortStyle: 'blur',
  shortCaptions: true,
  uploadCaptions: true,
  bleepSound: 'beep',
  bleepRules: { mild: false, extra: [], skip: [] },
};

export function getSettings(): Settings {
  const p = join(dir(), 'settings.json');
  if (!existsSync(p)) return { ...DEFAULTS };
  try {
    return { ...DEFAULTS, ...(JSON.parse(readFileSync(p, 'utf8')) as Partial<Settings>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  atomicWrite(join(dir(), 'settings.json'), JSON.stringify(next, null, 2));
  return next;
}

// ---- Token vault: encrypted with the OS keychain (DPAPI / Keychain) ----

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number; // ms epoch
  scope?: string;
}

const tokenPath = () => join(dir(), 'google.bin');

export function readTokens(): Tokens | null {
  const p = tokenPath();
  if (!existsSync(p)) return null;
  try {
    const buf = readFileSync(p);
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    return JSON.parse(json) as Tokens;
  } catch {
    return null;
  }
}

export function writeTokens(t: Tokens) {
  const json = JSON.stringify(t);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8');
  atomicWrite(tokenPath(), data);
}

export function clearTokens() {
  rmSync(tokenPath(), { force: true });
}
