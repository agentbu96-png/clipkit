import { shell } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { clearTokens, readTokens, type Tokens, writeTokens } from '../store';
import { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, isConfigured, SCOPES } from './config';

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><title>ClipKit</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#f5f5f7;
font:16px -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}h1{font-weight:600;font-size:28px;margin:0 0 8px}
p{color:#a1a1a6;margin:0}div{text-align:center}</style><div><h1>${title}</h1><p>${body}</p></div>`;

let pending: Promise<Tokens> | null = null;

export function signIn(): Promise<Tokens> {
  if (!isConfigured()) {
    return Promise.reject(new Error('YouTube sign-in is not set up in this build yet.'));
  }
  return (pending ??= doSignIn().finally(() => (pending = null)));
}

function doSignIn(): Promise<Tokens> {
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));

  return new Promise((resolve, reject) => {
    const server = createServer();
    const timer = setTimeout(() => finish(new Error('Sign-in timed out. Try again.')), 5 * 60_000);

    const finish = (err: Error | null, t?: Tokens) => {
      clearTimeout(timer);
      server.close();
      if (err) reject(err);
      else resolve(t!);
    };

    server.on('request', async (req, res) => {
      const port = (server.address() as AddressInfo).port;
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      if (err || !code || url.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/html' }).end(page('Sign-in cancelled', 'You can close this tab.'));
        return finish(new Error(err === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in failed. Try again.'));
      }
      try {
        const t = await tokenRequest({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          redirect_uri: `http://127.0.0.1:${port}/callback`,
        });
        writeTokens(t);
        res.writeHead(200, { 'content-type': 'text/html' }).end(page("You're in.", 'Head back to ClipKit. You can close this tab.'));
        finish(null, t);
      } catch (e) {
        res.writeHead(500, { 'content-type': 'text/html' }).end(page('Something went wrong', 'Head back to ClipKit and try again.'));
        finish(e as Error);
      }
    });

    server.on('error', (e) => finish(e));
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      const q = new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        redirect_uri: `http://127.0.0.1:${port}/callback`,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
      });
      void shell.openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
    });
  });
}

async function tokenRequest(params: Record<string, string>, keepRefresh?: string): Promise<Tokens> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, ...params }),
  });
  const j = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !j.access_token) {
    const e = new Error(j.error_description || j.error || 'Google sign-in failed.');
    (e as Error & { code?: string }).code = j.error;
    throw e;
  }
  return {
    access_token: j.access_token,
    refresh_token: j.refresh_token ?? keepRefresh,
    expires_at: Date.now() + (j.expires_in ?? 3600) * 1000,
    scope: j.scope,
  };
}

/** Returns a fresh access token, refreshing if it's about to expire. */
export async function accessToken(): Promise<string> {
  const t = readTokens();
  if (!t) throw new Error('Sign in to YouTube first.');
  if (t.expires_at - Date.now() > 60_000) return t.access_token;
  if (!t.refresh_token) throw new Error('Sign in to YouTube again.');
  try {
    const next = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token }, t.refresh_token);
    writeTokens(next);
    return next.access_token;
  } catch (e) {
    if ((e as Error & { code?: string }).code === 'invalid_grant') {
      clearTokens();
      throw new Error('Your YouTube sign-in expired. Sign in again.');
    }
    throw e;
  }
}

export async function signOut(): Promise<void> {
  const t = readTokens();
  clearTokens();
  if (t?.refresh_token || t?.access_token) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token ?? t.access_token)}`, {
      method: 'POST',
    }).catch(() => undefined);
  }
}

export const isSignedIn = () => readTokens() !== null;
