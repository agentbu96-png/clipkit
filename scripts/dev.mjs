// Dev: Vite for the UI, esbuild watch for main, then launch Electron.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const vite = await createServer({ configFile: 'vite.config.mts' });
await vite.listen();
const url = vite.resolvedUrls.local[0];

const main = spawn(process.execPath, ['scripts/build-main.mjs', '--watch'], { stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 1500));

const electron = (await import('electron')).default;
const app = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
app.on('close', () => {
  main.kill();
  void vite.close();
  process.exit(0);
});
