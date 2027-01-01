(async () => { try {
  const input = '@@INPUT@@';
  const api = window.clipkit;
  const info = await api.probe(input);
  const thumbs = await api.thumbs(input, 4);
  let last = null;
  api.onProgress((p) => (last = p.stage));
  const split = await api.split({ input, parts: 3, smart: true, smartWindow: 30 });
  const shorts = await api.shorts({ input, count: 1, length: 10, style: 'blur' });
  const clean = await api.bleep(input, [{ start: 5, end: 6 }], 'beep');
  const bite = await api.soundBite(input, { start: 5, end: 6 });
  const acct = await api.account();
  const settings = await api.saveSettings({ shortCount: 3 });
  return {
    duration: info.duration, thumbs: thumbs.filter(Boolean).length,
    parts: split.parts.map((p) => Math.round(p.duration)), shorts: shorts.shorts.length,
    clean: clean.name, cleanLength: Math.round(clean.duration), bite: bite.startsWith('data:audio/wav'),
    lastStage: last, signedIn: acct.signedIn, savedCount: settings.shortCount,
    ui: !!document.querySelector('.empty h1'),
  };
} catch (e) { return { error: String(e && e.message || e) }; } })()
