import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { appendFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Account, BleepSound, BleepSpan, Progress, PublishOptions, Settings, ShortsOptions, SplitOptions, WriteRequest } from '../shared/types';
import { aiConfigured, autoWrite } from './ai/writer';
import { findBadWords } from './ai/badwords';
import { listenForWords } from './ai/words';
import { bleepVideo, soundBite } from './engine/bleep';
import { probe } from './engine/probe';
import { thumbnails } from './engine/thumbs';
import { makeShorts } from './engine/shorts';
import { split } from './engine/split';
import { cancelJob, runJob } from './jobs';
import { getSettings, saveSettings } from './store';
import { myChannel } from './youtube/api';
import { isSignedIn, signIn, signOut } from './youtube/auth';
import { publish } from './youtube/publish';

const isMac = process.platform === 'darwin';
const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'm4v', 'avi', 'flv', 'webm', 'ts', 'mts', 'm2ts'];
let win: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 880,
    minHeight: 620,
    show: false,
    backgroundColor: '#0a0a0b',
    title: 'ClipKit',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 18, y: 18 },
    titleBarOverlay: isMac ? undefined : { color: '#0a0a0b', symbolColor: '#a1a1a6', height: 44 },
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win?.show());

  // Never let the UI navigate away or open windows; send links to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault();
  });

  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) void win.loadURL(dev);
  else void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'));

  win.on('closed', () => (win = null));

  // Automated end-to-end check used by CI: runs a script in the real UI.
  const smoke = process.env.CLIPKIT_SMOKE;
  if (smoke && existsSync(smoke)) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const out = await win!.webContents.executeJavaScript(require('node:fs').readFileSync(smoke, 'utf8'));
        process.stdout.write(`SMOKE_OK ${JSON.stringify(out)}\n`);
        app.exit(0);
      } catch (e) {
        process.stdout.write(`SMOKE_FAIL ${String(e)}\n`);
        app.exit(1);
      }
    });
  }
}

const send = (p: Progress) => win?.webContents.send('progress', p);

async function account(): Promise<Account> {
  if (!isSignedIn()) return { signedIn: false };
  try {
    const ch = await myChannel();
    return { signedIn: true, channelTitle: ch?.title ?? 'Your channel', channelThumb: ch?.thumb };
  } catch {
    return { signedIn: isSignedIn() };
  }
}

function registerIpc() {
  ipcMain.handle('video:pick', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose a video',
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: VIDEO_EXT }, { name: 'All files', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return probe(r.filePaths[0]);
  });

  ipcMain.handle('video:probe', (_e, p: string) => {
    if (typeof p !== 'string' || !existsSync(p) || !statSync(p).isFile()) throw new Error('That file could not be found.');
    return probe(p);
  });

  ipcMain.handle('video:thumbs', (_e, p: string, n: number) => thumbnails(p, Math.min(Math.max(1, n | 0), 24)));

  ipcMain.handle('video:split', (_e, o: SplitOptions) => runJob('split', send, (emit, signal) => split(o, emit, signal)));
  ipcMain.handle('video:shorts', (_e, o: ShortsOptions) =>
    runJob('shorts', send, (emit, signal) => makeShorts(o, emit, signal)),
  );
  ipcMain.handle('bleep:find', (_e, p: string, extra: string[]) =>
    runJob('bleep', send, async (emit, signal) => findBadWords(await listenForWords(p, emit, signal), extra)),
  );
  ipcMain.handle('bleep:apply', (_e, p: string, spans: BleepSpan[], sound: BleepSound) =>
    runJob('bleep', send, (emit, signal) => bleepVideo(p, spans, sound, emit, signal)),
  );
  ipcMain.handle('bleep:listen', (_e, p: string, span: BleepSpan) => soundBite(p, span));
  ipcMain.handle('yt:publish', (_e, o: PublishOptions) =>
    runJob('publish', send, (emit, signal) => publish(o, emit, signal)),
  );
  ipcMain.handle('ai:write', (_e, o: WriteRequest) => runJob('write', send, (emit, signal) => autoWrite(o, emit, signal)));
  ipcMain.handle('ai:ready', () => aiConfigured());
  ipcMain.handle('job:cancel', () => cancelJob());

  ipcMain.handle('shell:reveal', (_e, p: string) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) void shell.openPath(p);
    else shell.showItemInFolder(p);
  });
  ipcMain.handle('shell:open', (_e, url: string) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
  });

  ipcMain.handle('yt:account', () => account());
  ipcMain.handle('yt:signin', async () => {
    await signIn();
    win?.focus();
    return account();
  });
  ipcMain.handle('yt:signout', async () => {
    await signOut();
    return { signedIn: false } satisfies Account;
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:save', (_e, s: Partial<Settings>) => saveSettings(s));
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:update-ready', () => updateReady);
}

function setupMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
  );
}

let updateReady = false;

/**
 * Checks GitHub for a newer ClipKit at launch and every 4 hours, downloads
 * it in the background, then shows a "Restart to update" button. If the
 * person just closes the app instead, it installs on the way out.
 */
async function setupUpdates() {
  if (!app.isPackaged) return;
  const { autoUpdater } = await import('electron-updater');
  const logFile = join(app.getPath('userData'), 'update.log');
  const log = (m: string) => {
    try {
      appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`);
    } catch {
      /* ignore */
    }
  };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => log(`error ${String(e?.message ?? e)}`));
  autoUpdater.on('update-available', (i) => log(`found ${i.version}`));
  autoUpdater.on('update-not-available', () => log('up to date'));
  autoUpdater.on('update-downloaded', (i) => {
    log(`ready ${i.version}`);
    updateReady = true;
    win?.webContents.send('update', { ready: true, version: i.version });
  });
  const check = () => autoUpdater.checkForUpdates().catch((e) => log(`check failed ${String(e?.message ?? e)}`));
  void check();
  setInterval(check, 4 * 60 * 60 * 1000);
  ipcMain.handle('app:restart-update', () => {
    cancelJob();
    autoUpdater.quitAndInstall(true, true);
  });
}

app.whenReady().then(() => {
  registerIpc();
  setupMenu();
  createWindow();
  void setupUpdates();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => {
  cancelJob();
  if (!isMac) app.quit();
});
