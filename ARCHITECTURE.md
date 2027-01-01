# ClipKit — Architecture

Desktop app (Windows + macOS) that turns one long video into equal parts,
pulls the best moments out as vertical Shorts, and uploads everything to
YouTube with linked titles and descriptions.

## Stack

| Layer      | Choice                       | Why                                              |
|------------|------------------------------|--------------------------------------------------|
| Shell      | Electron                     | One codebase → Windows + Mac installers           |
| UI         | React + Vite, plain CSS      | Small, fast, no UI kit lock-in                    |
| Video      | Bundled ffmpeg + ffprobe     | Lossless stream copy, works offline, no installs  |
| YouTube    | Data API v3 over `fetch`     | No heavy SDK; resumable uploads survive drops     |
| Auth       | OAuth 2.0 loopback + PKCE    | Google's required flow for desktop apps           |
| Secrets    | Electron `safeStorage`       | Tokens encrypted with the OS keychain             |
| Ship       | electron-builder + GitHub CI | Builds .exe and .dmg on real Windows/Mac runners  |
| Updates    | electron-updater (GitHub)    | Friends get new versions automatically            |

## Process model

```
Renderer (React UI)  ──IPC (typed, preload bridge)──▶  Main process
  no Node access                                         ├─ engine/   ffmpeg jobs (child processes)
  contextIsolation on                                    ├─ youtube/  auth + upload
                                                         └─ store     settings + encrypted tokens
```

The renderer never touches the file system or network directly. Every
capability goes through a single `window.clipkit` bridge whose types live
in `src/shared/types.ts`, so UI and main stay in lockstep.

## Files

```
src/
  shared/types.ts         Job shapes, IPC channel contract
  main/
    main.ts               Window, menu, IPC wiring, auto-update
    jobs.ts               One-at-a-time job queue + cancel + progress fan-out
    store.ts              JSON settings + safeStorage token vault
    engine/
      ffmpeg.ts           Binary paths (asar-safe), run(), progress parsing
      probe.ts            Duration / resolution / audio presence
      split.ts            N equal parts, lossless (segment muxer)
      smart.ts            Snap cut points to nearby silence
      bleep.ts            Beep chosen moments, picture copied as-is
      shorts.ts           Loudness scan → top moments → 9:16 render
    youtube/
      config.ts           OAuth client (build-time), scopes
      auth.ts             Loopback + PKCE sign-in, refresh
      api.ts              Resumable upload, update, playlist, thumbnails
      publish.ts          Series logic: "Pt 1 of N", cross-links, playlist
  preload/preload.ts      contextBridge → window.clipkit
  renderer/               index.html, App.tsx, components/, styles.css
build/                    icons, mac entitlements
.github/workflows/        release.yml (win + mac builds on tag)
```

## How each feature works

**Split.** `ffprobe` reads the length. Cut times are `length / N * k`.
ffmpeg's segment muxer copies streams without re-encoding, so quality is
identical and a 2-hour 4K file splits in about a minute. Cuts land on the
nearest keyframe, so parts can be off by a second or two.

**Smart cut points.** Optional. Decodes audio only, runs `silencedetect`,
then moves each cut to the quiet gap closest to its target (within a
window, default ±90s). Falls back to the exact time if no gap exists.

**Shorts.** Decodes audio only through `ebur128` to get short-term
loudness every 100ms. Builds a smoothed curve, picks the loudest peaks
spaced at least one clip apart, and renders each to 1080×1920 H.264 —
either center-cropped or fitted over a blurred copy of itself.

**YouTube.** Sign-in opens the system browser; a one-shot local server
on 127.0.0.1 catches the code. Uploads use the resumable protocol in
16 MB chunks with retry. After every part is up, descriptions are
rewritten to link all parts, and a playlist is created for the series.

**Captions (speech to text).** `sherpa-onnx-node` runs Whisper base.en
(8-bit) on the CPU, with the Silero voice detector cutting speech into
≤15 s pieces. ffmpeg streams 16 kHz mono floats; the loop awaits each
async decode, so memory stays flat on long videos. Results are cached in
`userData/transcripts`. Models (~160 MB) download once from this repo's
`models-v1` release, checked by size and SHA-256.

**Bleep.** `ai/words.ts` runs Parakeet TDT 0.6B v2 (8-bit) over 20 s windows
that overlap by 2 s. It uses no voice detector, because yells over gunfire are
what a detector skips. Each word comes back with its time and is cached in
`userData/transcripts`. `ai/badwords.ts` (pure) sorts words into strong, mild,
custom and "unsure" (likely mishearings, off by default). `engine/bleep.ts`
streams each audio track ffmpeg → beeps → ffmpeg and copies the picture
untouched, so an 8-hour file uses flat memory. All tracks get the beeps.
Captions and AI text made from a clean copy are masked (`f***`). The model
lives in this repo's `models-v2` release (see models.yml).

**Burned-in Shorts captions.** Cues of ≤16 chars × 2 lines become an ASS
file (Inter Display Black, white with black outline, pop-in). ffmpeg runs
in a temp folder with the font copied in, so the `ass` filter uses plain
relative paths on every OS.

**Auto-write.** The source is transcribed once; each part/Short gets its
slice of the transcript. `.srt` files are written next to each file and
sent with `captions.insert` after upload. The app POSTs the transcript to
`server/supabase/functions/clipkit-write` with the user's Google access
token; the function checks the token's audience with Google, applies a
per-account daily limit (`clipkit_usage`), and calls Claude with a forced
tool call for strict JSON. The app then fixes chapters to YouTube's rules
(first at 0:00, ≥10 s apart, ≥3), merges tags under the 500-char cap, and
lays out the description: hook → creator's links → summary → chapters →
hashtags.

**Updates.** electron-updater checks at launch and every 4 hours,
downloads in the background, shows *Restart to update*, and otherwise
installs on quit. Problems are logged to `userData/update.log`.

## Scale notes

- Jobs run in child processes; the UI never blocks.
- Quotas: `videos.insert` has its own daily bucket (~100/day per Google
  project, shared by all users of one build). Other calls draw from
  10,000 units/day. Ask Google for more before a wide launch.
- While the Google project is in "Testing", only listed test users
  (up to 100) can sign in and tokens expire after 7 days. Submitting for
  verification removes both limits.
- Unsigned builds show a SmartScreen / Gatekeeper warning. Code signing
  (Windows cert, Apple Developer ID) removes it; CI is already wired for
  the secrets.
