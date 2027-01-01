// Browser-only stand-in for the Electron bridge, so the UI can be
// designed and tested in a normal browser (npm run dev:web).
import type { ClipKitAPI, Progress, Settings, VideoInfo } from '../shared/types';

export function installMock() {
  const listeners = new Set<(p: Progress) => void>();
  let settings: Settings = {
    descriptionTemplate: '{series} — Part {part} of {total}\n{next}\n\n{links}\n\nThanks for watching! Like + subscribe for more.',
    tags: ['gaming', 'call of duty'],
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
  let signedIn = false;
  let cancelled = false;

  const video: VideoInfo = {
    path: 'C:/Users/me/Videos/Youtube/CALL OF DUTY MW4 1ST PLAYTHROUGH.mp4',
    name: 'CALL OF DUTY MW4 1ST PLAYTHROUGH.mp4',
    dir: 'C:/Users/me/Videos/Youtube',
    size: 43e9,
    duration: 8547,
    width: 3840,
    height: 2160,
    fps: 60,
    hasAudio: true,
  };

  const fakeRun = async (kind: Progress['kind'], stages: string[]) => {
    cancelled = false;
    for (const stage of stages) {
      for (let r = 0; r <= 1.0001; r += 0.05) {
        if (cancelled) throw new Error('Cancelled');
        listeners.forEach((l) => l({ kind, stage, ratio: r }));
        await new Promise((res) => setTimeout(res, 40));
      }
    }
  };

  const frame = (i: number, n: number) => {
    const c = document.createElement('canvas');
    c.width = 200;
    c.height = 112;
    const g = c.getContext('2d')!;
    const hue = 200 + (i / n) * 60;
    const grad = g.createLinearGradient(0, 0, 200, 112);
    grad.addColorStop(0, `hsl(${hue} 30% 22%)`);
    grad.addColorStop(1, `hsl(${hue + 30} 40% 12%)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 200, 112);
    g.fillStyle = `hsl(${hue} 50% 60% / .35)`;
    g.beginPath();
    g.arc(60 + ((i * 37) % 90), 56, 26, 0, Math.PI * 2);
    g.fill();
    return c.toDataURL('image/jpeg', 0.7);
  };

  const parts = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      index: i + 1,
      path: `${video.dir}/x Pt${i + 1}.mp4`,
      name: `CALL OF DUTY MW4 1ST PLAYTHROUGH Pt${i + 1}.mp4`,
      duration: video.duration / n,
      size: video.size / n,
    }));

  const api: ClipKitAPI = {
    pickVideo: async () => video,
    probe: async () => video,
    pathForFile: () => video.path,
    thumbs: async (_p, n) => Array.from({ length: n }, (_, i) => frame(i, n)),
    split: async (o) => {
      await fakeRun('split', o.smart ? ['Finding quiet moments', 'Cutting'] : ['Cutting']);
      return { folder: `${video.dir}/x - ${o.parts} Parts`, parts: parts(o.parts) };
    },
    shorts: async (o) => {
      await fakeRun('shorts', ['Listening for hype moments', 'Making Shorts']);
      return {
        folder: `${video.dir}/Shorts`,
        shorts: Array.from({ length: o.count }, (_, i) => ({
          index: i + 1,
          path: `${video.dir}/Short${i + 1}.mp4`,
          name: `CALL OF DUTY MW4 1ST PLAYTHROUGH Short${i + 1}.mp4`,
          start: ((i * 1931) % 8000) + 200,
          duration: o.length,
          score: 1 - i * 0.15,
        })),
      };
    },
    findBadWords: async () => {
      await fakeRun('bleep', ['Listening for bad words']);
      const say: Array<[string, 'strong' | 'mild' | 'unsure', string, number]> = [
        ['shit', 'strong', 'oh shit, he is right behind you', 14],
        ['bullshit', 'strong', 'that is such bullshit I shot him', 5],
        ['damn', 'mild', 'damn, that was a crazy play', 6],
        ['frick', 'unsure', 'shut the frick up and heal me', 2],
      ];
      let id = 0;
      return say.flatMap(([word, level, context, n]) =>
        Array.from({ length: n }, (_, i) => {
          const start = 90 + ((i + 1) * 613 + word.length * 977) % 8300;
          return { id: id++, word, level, context, start, end: start + 0.4 };
        }),
      );
    },
    bleep: async () => {
      await fakeRun('bleep', ['Adding the beeps', 'Saving the clean video']);
      return { ...video, name: video.name.replace('.mp4', ' (Clean).mp4'), path: video.path.replace('.mp4', ' (Clean).mp4') };
    },
    soundBite: async () => 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQAAAAA=',
    cancel: async () => void (cancelled = true),
    reveal: async () => undefined,
    openUrl: async (u) => void window.open(u),
    account: async () => (signedIn ? { signedIn, channelTitle: 'AgentBU' } : { signedIn }),
    signIn: async () => ((signedIn = true), { signedIn, channelTitle: 'AgentBU' }),
    signOut: async () => ((signedIn = false), { signedIn }),
    publish: async (o) => {
      await fakeRun('publish', ['Uploading Part 1', 'Linking all the parts together']);
      const all = [...o.parts, ...o.shorts];
      return {
        videos: all.map((a, i) => ({ path: a.path, id: `vid${i}`, url: `https://youtu.be/vid${i}`, title: a.title })),
        playlistUrl: o.makePlaylist ? 'https://www.youtube.com/playlist?list=PLx' : undefined,
      };
    },
    aiReady: async () => true,
    autoWrite: async (o) => {
      await fakeRun('write', ['Listening to the video', 'Writing']);
      return {
        items: o.items.map((it, i) => ({
          path: it.path,
          title:
            it.kind === 'short'
              ? ['He did NOT see that coming 😳', 'Clutch 1v3 on the bridge', 'Snowstorm sniper chaos'][i % 3] + ' #Shorts'
              : `MW4 First Playthrough: The Snowstorm Ambush${it.part ? ` (Part ${it.part})` : ''}`,
          description:
            'My first ever MW4 playthrough gets wild in the snow.\n\n' +
            settings.descriptionTemplate +
            '\n\nWe push across the field to link up with Charlie Platoon and it all goes wrong fast.\n\nCHAPTERS\n0:00 Drop in\n2:14 The radio call\n4:30 Field push\n\n#CallOfDuty #MW4 #Gaming',
          tags: ['call of duty', 'mw4', 'mw4 campaign', 'first playthrough', ...settings.tags],
          chapters: [
            { at: 0, label: 'Drop in' },
            { at: 134, label: 'The radio call' },
            { at: 270, label: 'Field push' },
          ],
          pinnedComment: 'Rate the gameplay 1–10 👇',
          captions: o.captions && it.kind !== 'short' ? it.path.replace(/\.mp4$/, '.srt') : undefined,
        })),
      };
    },
    getSettings: async () => settings,
    saveSettings: async (s) => (settings = { ...settings, ...s }),
    version: async () => '1.1.0',
    updateReady: async () => false,
    restartToUpdate: async () => undefined,
    onUpdate: () => () => undefined,
    onProgress: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  window.clipkit = api;
}
