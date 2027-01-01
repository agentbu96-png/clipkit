# ClipKit

Turn one long video into equal parts, pull the best moments out as
vertical Shorts, and post everything to YouTube with linked titles and
descriptions. Runs on Windows and Mac.

## Install (for friends and family)

Download the newest version from the
[Releases page](https://github.com/agentbu96-png/clipkit/releases/latest).

**Windows:** run `ClipKit-Setup-x.y.z.exe`. If a blue "Windows protected
your PC" box shows up, click **More info → Run anyway**. ClipKit opens and
puts an icon on your desktop. It updates itself from then on.

**Mac (Apple Silicon):** open `ClipKit-x.y.z-arm64.dmg` and drag ClipKit
into Applications. The first time, macOS may block it: open
**System Settings → Privacy & Security**, scroll down, click **Open Anyway**.

## Use it

1. Drop a video on the window (or click **Choose video**).
2. **Bleep** (optional): ClipKit listens to the whole video and lists every
   bad word with its time. Play any of them, turn beeps on or off, add your
   own words, then press **Make clean video**. The picture keeps its full
   quality, the original is untouched, and Split, Shorts and Upload then
   use the clean copy. Do this first, so every part comes out clean.
   It can miss a word under loud game sound, so listen before you post.
3. **Split:** pick how many parts. Turn on *Cut at quiet moments* so no
   one gets cut off mid-sentence. Parts land in a new folder next to the
   video, at full quality.
4. **Shorts:** pick how many and how long. ClipKit listens for the
   loudest, most exciting moments and makes 1080×1920 vertical clips.
   Turn on *Add captions* for big bold words on screen.
5. **Upload:** connect YouTube and press **Write it for me**. ClipKit
   listens to the video on your computer, then writes a title, a
   description with chapters, tags and a comment to pin for every part
   and Short. Open any video to change the words. Your own links (use the
   *Links to all parts* button) are added to every description. Each part
   links to every other part, and a playlist is made for the series.

The first time captions run, ClipKit downloads a 160 MB speech model.
Bleep downloads its own 660 MB model the first time. After that, listening
works offline. (Bleep uses NVIDIA Parakeet TDT 0.6B v2, CC-BY-4.0.)

## One-time YouTube setup (owner only)

YouTube upload needs a free Google project. Do this once; every copy of
ClipKit you build uses it.

1. Go to [console.cloud.google.com](https://console.cloud.google.com/projectcreate),
   create a project named **ClipKit**.
2. Turn on the [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
3. [OAuth consent screen](https://console.cloud.google.com/auth/overview):
   app name *ClipKit*, audience **External**, add your email. Under
   **Audience → Test users**, add the Gmail of every friend who will use it
   (up to 100).
4. [Credentials](https://console.cloud.google.com/apis/credentials) →
   **Create credentials → OAuth client ID → Desktop app**. Copy the
   client ID and secret.
5. In the GitHub repo: **Settings → Secrets and variables → Actions**, add
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. For local builds, put
   them in a `.env` file (see `.env.example`).

While the Google app is in *Testing*, sign-ins last 7 days and only test
users can connect. To open it to anyone, submit the app for Google
verification.

## One-time auto-write setup (owner only)

The writing runs on a tiny server so the AI key never ships inside the app.

1. Make a free project at [supabase.com](https://supabase.com/dashboard/new).
2. In **SQL Editor**, run `server/supabase/migrations/0001_clipkit_usage.sql`.
3. **Edge Functions → Deploy a new function → Via editor**, name it
   `clipkit-write`, paste `server/supabase/functions/clipkit-write/index.ts`,
   deploy, then turn **off** *Verify JWT* in its settings.
4. **Edge Functions → Secrets**: add `ANTHROPIC_API_KEY` (from
   [console.anthropic.com](https://console.anthropic.com/settings/keys)) and
   `GOOGLE_CLIENT_ID`. Optional: `CLIPKIT_DAILY_LIMIT` (default 60 per
   account per day), `CLIPKIT_MODEL`.
5. GitHub repo → **Settings → Secrets and variables → Actions → Variables**:
   add `CLIPKIT_AI_URL` = the function's URL (or change the default in `scripts/build-main.mjs`).
6. Once: **Actions → Speech model → Run workflow** (hosts the captions
   model on GitHub).

Each video costs about 1–2 cents of AI use.

## Ship a new version

```
npm version patch      # bumps 1.0.0 → 1.0.1 and makes a git tag
git push --follow-tags # GitHub builds Windows + Mac and publishes the release
```

## Develop

```
npm install
npm run dev        # app with live reload
npm run dev:web    # UI only, in a browser, with fake data
npm test           # video engine + description tests
npm run typecheck
npm run dist:win   # local Windows installer → release/
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how it's built.

## Optional: remove the security warnings

- **Windows:** buy a code-signing certificate, add `WIN_CSC_LINK` and
  `WIN_CSC_KEY_PASSWORD` secrets.
- **Mac:** join the Apple Developer Program ($99/yr), add `MAC_CSC_LINK`,
  `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
  `APPLE_TEAM_ID`. This also turns on Mac auto-updates.
