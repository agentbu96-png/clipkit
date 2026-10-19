// Shared contract between the main process and the UI.

export interface VideoInfo {
  path: string;
  name: string;
  dir: string;
  size: number;
  duration: number; // seconds
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export interface SplitOptions {
  input: string;
  parts: number;
  smart: boolean;
  smartWindow: number; // seconds either side of the target to look for silence
}

export interface PartFile {
  index: number; // 1-based
  path: string;
  name: string;
  duration: number;
  size: number;
}

export interface SplitResult {
  folder: string;
  parts: PartFile[];
}

export type ShortStyle = 'crop' | 'blur';

export interface ShortsOptions {
  input: string;
  count: number;
  length: number; // seconds per short
  style: ShortStyle;
  captions?: boolean; // burn big on-screen captions into each Short
}

export interface ShortFile {
  index: number;
  path: string;
  name: string;
  start: number;
  duration: number;
  score: number; // 0..1 relative hype
}

export interface ShortsResult {
  folder: string;
  shorts: ShortFile[];
}

export type Privacy = 'private' | 'unlisted' | 'public';

export interface PublishItem {
  path: string;
  title: string;
  isShort?: boolean;
  /** Per-video description (may use {links} {next} {part}…). Falls back to the shared one. */
  description?: string;
  /** Per-video tags. Falls back to the shared list. */
  tags?: string[];
  /** .srt file to attach as YouTube captions. */
  captions?: string;
}

export interface PublishOptions {
  series: string; // e.g. "Call of Duty MW4 – 1st Playthrough"
  description: string; // user's base description (links, socials)
  tags: string[];
  privacy: Privacy;
  parts: PublishItem[];
  shorts: PublishItem[];
  makePlaylist: boolean;
  madeForKids: boolean;
  categoryId: string;
  captions?: boolean; // attach each item's .srt as YouTube captions
}

export interface PublishedVideo {
  path: string;
  id: string;
  url: string;
  title: string;
}

export interface PublishResult {
  videos: PublishedVideo[];
  playlistUrl?: string;
  warnings?: string[];
}

export interface Account {
  signedIn: boolean;
  channelTitle?: string;
  channelThumb?: string;
}

// ---- Auto-write: captions + titles + descriptions + tags + chapters ----

export interface Segment {
  start: number; // seconds
  end: number;
  text: string;
}

export interface WriteItem {
  path: string;
  kind: 'full' | 'part' | 'short';
  part?: number; // 1-based, for parts
  total?: number; // number of parts
  start: number; // where this item begins in the source video (seconds)
  duration: number;
}

export interface WriteRequest {
  source: string; // the original long video
  series: string;
  items: WriteItem[];
  captions: boolean; // also write .srt files for YouTube captions
}

export interface Chapter {
  at: number; // seconds into this video
  label: string;
}

export interface WrittenMeta {
  path: string;
  title: string;
  description: string; // template: may contain {links} {next} {part} {total} {series}
  tags: string[];
  chapters: Chapter[];
  pinnedComment?: string;
  captions?: string; // .srt path
}

export interface WriteResult {
  items: WrittenMeta[];
}

export interface Settings {
  descriptionTemplate: string;
  tags: string[];
  privacy: Privacy;
  categoryId: string;
  smart: boolean;
  shortLength: number;
  shortCount: number;
  shortStyle: ShortStyle;
  shortCaptions: boolean;
  uploadCaptions: boolean;
}

export type JobKind = 'probe' | 'split' | 'shorts' | 'publish' | 'write';

export interface Progress {
  kind: JobKind;
  stage: string; // human sentence, e.g. "Finding quiet moments"
  ratio: number; // 0..1, or -1 when unknown
  detail?: string;
}

export interface ClipKitAPI {
  pickVideo(): Promise<VideoInfo | null>;
  probe(path: string): Promise<VideoInfo>;
  pathForFile(file: File): string;
  thumbs(path: string, count: number): Promise<string[]>;
  split(o: SplitOptions): Promise<SplitResult>;
  shorts(o: ShortsOptions): Promise<ShortsResult>;
  cancel(): Promise<void>;
  reveal(path: string): Promise<void>;
  openUrl(url: string): Promise<void>;

  account(): Promise<Account>;
  signIn(): Promise<Account>;
  signOut(): Promise<Account>;
  publish(o: PublishOptions): Promise<PublishResult>;
  autoWrite(o: WriteRequest): Promise<WriteResult>;
  aiReady(): Promise<boolean>;

  getSettings(): Promise<Settings>;
  saveSettings(s: Partial<Settings>): Promise<Settings>;
  version(): Promise<string>;
  updateReady(): Promise<boolean>;
  restartToUpdate(): Promise<void>;
  onUpdate(cb: (u: { ready: boolean; version: string }) => void): () => void;

  onProgress(cb: (p: Progress) => void): () => void;
}
