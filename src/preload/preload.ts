import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ClipKitAPI, Progress } from '../shared/types';

const invoke = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args);

const api: ClipKitAPI = {
  pickVideo: () => invoke('video:pick'),
  probe: (p) => invoke('video:probe', p),
  pathForFile: (f) => webUtils.getPathForFile(f),
  thumbs: (p, n) => invoke('video:thumbs', p, n),
  split: (o) => invoke('video:split', o),
  shorts: (o) => invoke('video:shorts', o),
  cancel: () => invoke('job:cancel'),
  reveal: (p) => invoke('shell:reveal', p),
  openUrl: (u) => invoke('shell:open', u),

  account: () => invoke('yt:account'),
  signIn: () => invoke('yt:signin'),
  signOut: () => invoke('yt:signout'),
  publish: (o) => invoke('yt:publish', o),

  getSettings: () => invoke('settings:get'),
  saveSettings: (s) => invoke('settings:save', s),
  version: () => invoke('app:version'),

  onProgress: (cb) => {
    const h = (_: unknown, p: Progress) => cb(p);
    ipcRenderer.on('progress', h);
    return () => ipcRenderer.removeListener('progress', h);
  },
};

contextBridge.exposeInMainWorld('clipkit', api);
