// Bundles the Electron main + preload with esbuild.
// Google OAuth client is read from env (or .env) and baked in.
import { build, context } from 'esbuild';
import { existsSync, readFileSync } from 'node:fs';

if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const watch = process.argv.includes('--watch');
const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  external: ['electron', 'ffmpeg-static', 'ffprobe-static', 'electron-updater', 'sherpa-onnx-node'],
  define: {
    __GOOGLE_CLIENT_ID__: JSON.stringify(process.env.GOOGLE_CLIENT_ID ?? ''),
    __GOOGLE_CLIENT_SECRET__: JSON.stringify(process.env.GOOGLE_CLIENT_SECRET ?? ''),
    // Not a secret: the writing helper checks every caller's Google sign-in.
    __CLIPKIT_AI_URL__: JSON.stringify(process.env.CLIPKIT_AI_URL || 'https://axscbkfgnqluwoudaglf.supabase.co/functions/v1/clipkit-write'),
  },
  logLevel: 'info',
};
const entries = [
  { ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.js' },
  { ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/main/preload.js' },
];

if (watch) {
  for (const e of entries) await (await context(e)).watch();
} else {
  await Promise.all(entries.map((e) => build(e)));
}
