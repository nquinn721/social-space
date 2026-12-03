import type { BrandInspirationals, InspirationalPacing, InspirationalPhrase, InspirationalStyle, Platform, TextOverlay, Video, VideoCategory, Workspace } from './model';
import { livePosts, sum, ZERO, type Numbers, type PostResult } from './results';
import { isFailed, isScheduled } from './postQueue';
import { round } from './textOverlays';

export const DEFAULT_INSPIRATIONAL_STYLE: InspirationalStyle = {
  position: 'top',
  size: 'medium',
  style: 'outline',
  animation: 'fade',
  font: 'sans',
  color: 'white',
  autoVary: true,
  twoBeat: true,
  pacing: 'two-beat',
  showSafeZone: true,
};

export const DEFAULT_AUDIO_VOLUME = 0.35;

/** Resolves effective Grok generation pacing from saved style (backward-compatible with older twoBeat boolean). */
export function effectivePacing(style: Pick<InspirationalStyle, 'pacing' | 'twoBeat'>): InspirationalPacing {
  if (style.pacing === 'two-beat' || style.pacing === 'mix' || style.pacing === 'single') return style.pacing;
  return style.twoBeat ? 'two-beat' : 'single';
}

/** Returns a brand's Inspirationals configuration with safe defaults for any missing fields. */
export function brandInspirationals(workspace: Workspace, brandId: string): BrandInspirationals {
  const saved = (workspace.inspirationals ?? []).find((item) => item.brandId === brandId);
  if (!saved) {
    return {
      brandId,
      direction: '',
      baseClips: [],
      audioTracks: [],
      audioVolume: DEFAULT_AUDIO_VOLUME,
      style: { ...DEFAULT_INSPIRATIONAL_STYLE },
      phrases: [],
    };
  }
  const mergedStyle = { ...DEFAULT_INSPIRATIONAL_STYLE, ...(saved.style ?? {}) };
  mergedStyle.pacing = effectivePacing(mergedStyle);
  return {
    brandId,
    direction: saved.direction ?? '',
    categoryId: saved.categoryId,
    baseClips: [...(saved.baseClips ?? [])],
    audioTracks: [...(saved.audioTracks ?? [])],
    audioVolume: typeof saved.audioVolume === 'number' && Number.isFinite(saved.audioVolume) ? saved.audioVolume : DEFAULT_AUDIO_VOLUME,
    style: mergedStyle,
    phrases: [...(saved.phrases ?? [])],
  };
}

/** Replaces or inserts a brand's Inspirationals configuration inside the workspace. */
export function withBrandInspirationals(workspace: Workspace, next: BrandInspirationals): Workspace {
  const others = (workspace.inspirationals ?? []).filter((item) => item.brandId !== next.brandId);
  return { ...workspace, inspirationals: [...others, next] };
}

/** Normalized deduplication key so minor punctuation/case differences never create duplicate quotes. */
export function phraseKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

export type PhraseDraft = {
  text: string;
  hook?: string;
  tag?: string;
  caption?: string;
  hashtags?: string[];
};

/** Appends unique new phrases to a brand's bank (newest at top), skipping duplicates already saved. */
export function mergePhrases(existing: InspirationalPhrase[], incoming: PhraseDraft[], now = Date.now()): { phrases: InspirationalPhrase[]; added: number } {
  const seen = new Set(existing.map((item) => phraseKey(item.text)).filter(Boolean));
  const fresh: InspirationalPhrase[] = [];
  incoming.forEach((draft, index) => {
    const text = draft.text.trim();
    const key = phraseKey(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const hook = draft.hook?.trim();
    const tag = draft.tag?.trim();
    const caption = draft.caption?.trim();
    const hashtags = draft.hashtags?.map((item) => item.replace(/^#+/, '').trim()).filter(Boolean);
    fresh.push({
      id: crypto.randomUUID(),
      text,
      ...(hook ? { hook } : {}),
      ...(tag ? { tag } : {}),
      ...(caption ? { caption } : {}),
      ...(hashtags?.length ? { hashtags } : {}),
      createdAt: now + index,
    });
  });
  return { phrases: [...fresh, ...existing], added: fresh.length };
}

export type PhraseLifecycle = 'unused' | 'queued' | 'scheduled' | 'posted' | 'failed';
export type PhraseStatus = {
  state: PhraseLifecycle;
  video?: Video;
  metrics: Numbers;
  hasMetrics: boolean;
  /** Earliest scheduled go-live time (ms) when scheduled on Ayrshare. */
  scheduledAt?: number;
  /** Socials where this phrase is scheduled or already posted. */
  platforms: Platform[];
};

/** Links a saved phrase back to its rendered library video, schedule timing, and live Ayrshare metrics. */
export function phraseStatus(phrase: InspirationalPhrase, workspace: Workspace, results: Record<string, PostResult> = {}): PhraseStatus {
  const videos = workspace.videos ?? [];
  const video = (phrase.videoId ? videos.find((item) => item.id === phrase.videoId) : undefined)
    ?? videos.find((item) => item.inspirationalId === phrase.id);
  if (!video) return { state: 'unused', metrics: ZERO, hasMetrics: false, platforms: [] };
  const live = livePosts(video);
  const metrics = sum(live.map((post) => results[post.id] ?? ZERO));
  const hasMetrics = live.some((post) => Boolean(results[post.id]));
  if (video.posted.length > 0) return { state: 'posted', video, metrics, hasMetrics, platforms: [...video.posted] };
  const platforms = Object.keys(video.scheduled ?? {}) as Platform[];
  const scheduledPlatforms = platforms.filter((platform) => isScheduled(video, platform));
  if (scheduledPlatforms.length > 0) {
    const times = scheduledPlatforms.map((platform) => video.scheduled![platform]!.at).filter((time) => Number.isFinite(time));
    return {
      state: 'scheduled',
      video,
      metrics,
      hasMetrics,
      scheduledAt: times.length ? Math.min(...times) : undefined,
      platforms: scheduledPlatforms,
    };
  }
  const failedPlatforms = platforms.filter((platform) => isFailed(video, platform));
  if (failedPlatforms.length > 0) return { state: 'failed', video, metrics, hasMetrics, platforms: failedPlatforms };
  return { state: 'queued', video, metrics, hasMetrics, platforms: [] };
}

export type TopPhrase = { phrase: InspirationalPhrase; views: number; likes: number };

/** Highest-performing posted phrases of a brand, used to steer Grok's "More like my top performers" prompt. */
export function topPerformingPhrases(workspace: Workspace, brandId: string, results: Record<string, PostResult>, limit = 5): TopPhrase[] {
  const config = brandInspirationals(workspace, brandId);
  return config.phrases
    .map((phrase) => {
      const status = phraseStatus(phrase, workspace, results);
      return { phrase, views: status.metrics.views, likes: status.metrics.likes, active: status.state === 'posted' && (status.metrics.views > 0 || status.metrics.likes > 0) };
    })
    .filter((item) => item.active)
    .sort((a, b) => b.views - a.views || b.likes - a.likes)
    .slice(0, limit)
    .map(({ phrase, views, likes }) => ({ phrase, views, likes }));
}

/**
 * Picks the next base clip from the pool, rotating cleanly so the same clip is never used back-to-back
 * when the pool has 2 or more clips.
 */
export function pickClipFromPool(clips: string[], lastUsed?: string, step = 0): string | null {
  if (!clips.length) return null;
  if (clips.length === 1) return clips[0];
  const lastIndex = lastUsed ? clips.indexOf(lastUsed) : -1;
  const start = lastIndex >= 0 ? (lastIndex + 1) % clips.length : 0;
  return clips[(start + step) % clips.length];
}

/** Rotates through optional background music tracks cleanly. */
export function pickTrackFromPool(tracks: string[], step = 0): string | undefined {
  if (!tracks.length) return undefined;
  return tracks[step % tracks.length];
}

/**
 * Splits a multi-sentence block ("First point. Second point.") into clean individual thoughts
 * so viewers never have to read two separate sentences jammed onto the same screen.
 */
export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“'‘])/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : [cleaned];
}

const wordCount = (text: string) => Math.max(1, text.trim().split(/\s+/).filter(Boolean).length);
const BEAT_GAP = 0.2;

/**
 * Builds calm, readable text overlays with ONE short thought per screen and word-weighted timing
 * (plus a clean 0.2s visual breath between beats so the brain naturally separates each idea).
 * - Multi-beat mode (default when style.twoBeat is on): renders each beat on its own screen
 *   (hook -> quote, or automatically splits multi-sentence quotes into individual beats).
 *   A single-sentence phrase with no hook stays on screen cleanly as 1 beat (supports mixing 1-beat & 2-beat!).
 * - Single-quote mode (style.twoBeat off): holds one clean line across the clip.
 */
export function overlaysForPhrase(phrase: Pick<InspirationalPhrase, 'text' | 'hook'>, style: InspirationalStyle, duration: number): TextOverlay[] {
  const total = Math.max(2, round(duration || 8));
  const hook = phrase.hook?.trim() ?? '';
  const text = phrase.text.trim();
  const common = {
    position: style.position,
    size: style.size,
    style: style.style,
    font: style.font,
    color: style.color,
  } as const;

  let lines: string[];
  if (style.twoBeat) {
    const sentences = splitSentences(text);
    lines = [...(hook ? [hook] : []), ...sentences].filter(Boolean);
    // On short clips (< 9s), cap at 2 beats when hook + 2 sentences would rush reading:
    // drop the extra header hook and keep the two real sentences so each screen gets plenty of time.
    if (lines.length > 2 && hook && sentences.length >= 2 && total < 9) {
      lines = sentences.slice(0, 2);
    } else if (lines.length > 3) {
      lines = lines.slice(0, 3);
    }
  } else {
    const single = text || hook;
    lines = single ? [single] : [];
  }

  if (!lines.length) return [];
  const endEdge = round(Math.max(1.5, total - 0.1));
  if (lines.length === 1) {
    return [{ id: 'quote', text: lines[0], start: 0, end: endEdge, animation: style.animation, ...common }];
  }

  const gapTotal = BEAT_GAP * (lines.length - 1);
  const usable = Math.max(lines.length * 1.2, endEdge - gapTotal);
  const weights = lines.map((line) => wordCount(line) + 2); // +2 gives short hooks enough breathing room
  const weightSum = weights.reduce((acc, value) => acc + value, 0);
  let cursor = 0;

  return lines.map((line, index) => {
    const last = index === lines.length - 1;
    const span = last ? Math.max(1.2, endEdge - cursor) : Math.max(1.5, (usable * weights[index]) / weightSum);
    const start = round(cursor);
    const end = last ? endEdge : round(Math.min(endEdge - 1.2, cursor + span));
    cursor = round(end + BEAT_GAP);
    return {
      id: index === 0 ? 'hook' : index === 1 ? 'quote' : `beat-${index + 1}`,
      text: line,
      start,
      end,
      animation: index === 0 && style.animation !== 'none' ? 'fade' : style.animation,
      ...common,
    };
  });
}

/** Finds the category to save Inspirationals into, creating an "Inspirationals" category on the brand if needed. */
export function ensureInspirationalCategory(workspace: Workspace, brandId: string, preferredId?: string): { workspace: Workspace; category: VideoCategory } {
  const brandCategories = (workspace.categories ?? []).filter((item) => item.brandId === brandId);
  const existing = (preferredId ? brandCategories.find((item) => item.id === preferredId) : undefined)
    ?? brandCategories.find((item) => /inspirational/i.test(item.name));
  if (existing) return { workspace, category: existing };
  const category: VideoCategory = { id: crypto.randomUUID(), brandId, name: 'Inspirationals' };
  return { workspace: { ...workspace, categories: [...(workspace.categories ?? []), category] }, category };
}

/** Short title safe for YouTube Shorts (<= 100 chars) and the video list. */
export function titleFromPhrase(phrase: Pick<InspirationalPhrase, 'text' | 'hook'>): string {
  const raw = (phrase.text.trim() || phrase.hook?.trim() || 'Inspirational').replace(/\s+/g, ' ');
  return raw.length > 72 ? `${raw.slice(0, 71).trimEnd()}…` : raw;
}

/** Builds a ready-to-queue library Video from a rendered inspirational clip. */
export function buildInspirationalVideo(params: {
  brandId: string;
  categoryId: string;
  phrase: InspirationalPhrase;
  renderedPath: string;
  baseClip: string;
  overlays: TextOverlay[];
  direction: string;
  createdAt?: number;
}): Video {
  const { brandId, categoryId, phrase, renderedPath, baseClip, overlays, direction } = params;
  const title = titleFromPhrase(phrase);
  const fullQuote = [phrase.hook?.trim(), phrase.text.trim()].filter(Boolean).join(' — ');
  const caption = phrase.caption?.trim() || fullQuote;
  const hashtags = phrase.hashtags?.length ? phrase.hashtags : ['inspiration', 'mindset', 'dailyquote'];
  return {
    id: crypto.randomUUID(),
    brandId,
    categoryId,
    title,
    mediaSource: renderedPath,
    caption,
    posted: [],
    createdAt: params.createdAt ?? Date.now(),
    inspirationalId: phrase.id,
    baseClip,
    details: {
      hashtags,
      youtubeTitle: title.slice(0, 100),
      madeWithAi: true,
      shareToFeed: true,
      madeForKids: false,
    },
    textEdit: {
      sourcePath: baseClip,
      overlays,
      direction: direction || undefined,
    },
  };
}

/** Clean basename of a local Windows or POSIX file path. */
export function fileLabel(path: string): string {
  const parts = path.trim().split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
