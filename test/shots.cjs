// Renders the UI (with the browser mock) at several states and saves PNGs.
const { app, BrowserWindow } = require('electron');
const { writeFileSync, mkdirSync } = require('fs');
const path = require('path');
const out = process.env.SHOTS || path.join(__dirname, '.out', 'shots');
mkdirSync(out, { recursive: true });
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1120, height: 760, show: false, backgroundColor: '#121316', webPreferences: { offscreen: true } });
  await w.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'));
  const js = (s) => w.webContents.executeJavaScript(s);
  const shot = async (name) => { await sleep(500); writeFileSync(path.join(out, name + '.png'), (await w.capturePage()).toPNG()); };
  const click = (text) => js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(text)}))?.click()`);
  await shot('1-empty');
  await click('Choose video'); await sleep(800); await shot('2-split');
  await click('Split into'); await sleep(300); await shot('3-progress'); await sleep(2500); await shot('4-split-done');
  await click('Shorts'); await sleep(300); await click('Make'); await sleep(3500); await shot('5-shorts');
  await click('Upload'); await sleep(300); await shot('6-upload');
  await click('Connect YouTube to upload'); await sleep(300); await click('Upload '); await sleep(3500); await shot('7-published');
  w.setSize(820, 900); await sleep(300); await click('Shorts'); await shot('8-narrow');
  app.quit();
});
