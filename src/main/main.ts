import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Account, Progress, PublishOptions, Settings, ShortsOptions, SplitOptions } from '../shared/types';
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
  ipcMain.handle('yt:publish', (_e, o: PublishOptions) =>
    runJob('publish', send, (emit, signal) => publish(o, emit, signal)),
  );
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

async function setupUpdates() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoDownload = true;
    await autoUpdater.checkForUpdatesAndNotify();
  } catch {
    // Offline or no release feed yet; try again next launch.
  }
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
