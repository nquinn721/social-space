import type { Channel } from './channelModel';
export type Platform = 'x' | 'instagram' | 'tiktok' | 'youtube' | 'facebook';
export type View = 'today' | 'brands' | 'calendar' | 'results' | 'comments' | 'origin' | 'updates' | 'settings';
export const VIEWS: View[] = ['today', 'brands', 'calendar', 'results', 'comments', 'origin', 'updates', 'settings'];
/** identity: where name and username are edited (Instagram's Accounts Center). */
export type PlatformAction = 'create' | 'addProfile' | 'manage' | 'post' | 'developer' | 'identity';
/** platformId: the account's own ID on the social (e.g. the Instagram account ID), when known. */
export type AccountProfile = { platformId?: string; displayName?: string; bio?: string; website?: string; signupEmail?: string; imagePath?: string; birthday?: string; /** This social's own picture instead of the brand's (a brand pictures file name, so it syncs). */ imageFile?: string; /** Channel keywords or tags (YouTube's channel keywords), without # signs. */ keywords?: string[] };
/**
 * One profile of a brand on one social. status says whether it really exists there:
 * 'planned' is only saved in Social Space and still has to be created, 'active' is live on the social.
 * brandId ties it to its brand; accounts saved before brands existed get one when the workspace loads.
 */
export type Account = { id: string; platform: Platform; label: string; handle: string; status: 'planned' | 'active'; notes: string; brandId?: string } & AccountProfile;
/** A brand or category, e.g. "Massage With Mia", that owns one profile per social. */
/** Names of files in the app's brand pictures folder (`<sha256>.jpg`), not paths, so they sync. */
export type BrandImage = { file: string; banner?: string; prompt?: string };
/** The brand's Ayrshare profile; its profile key is kept in Windows Credential Manager, not here. */
export type BrandAyrshare = { refId: string; title: string };
export type Brand = { id: string; name: string; notes: string; /** Used on every profile of the brand unless a profile has its own. */ image?: BrandImage; ayrshare?: BrandAyrshare };
/** Profile description limits on each platform, used to keep drafts postable. */
export const BIO_LIMITS: Record<Platform, number> = { instagram: 150, tiktok: 80, youtube: 1000, x: 160, facebook: 101 };
/** What a category's new posts start with: a short description and its usual hashtags. */
export type PostDefaults = { caption: string; hashtags: string[] };
/** A segment of a brand, e.g. "Bunny" inside "Animals". It has no accounts of its own: its videos post to the brand's profiles. */
export type VideoCategory = { id: string; brandId: string; name: string; defaults?: PostDefaults };
/** One video of a category. It goes to every social of its brand; posted lists where it is up. */
/** An AI video source still making a library video. Cleared once the finished file is saved. */
export type VideoGeneration = { sourceId: string; sourceName: string; provider: 'kling' | 'grok'; taskId: string; prompt: string; status: 'working' | 'failed'; message?: string };
/**
 * What goes out with a video besides the file. The description is the video's caption.
 * coverMs: the moment of the video used as its cover. madeWithAi: labels it as AI-made where the social asks.
 * shareToFeed: an Instagram Reel also shows in the main feed. madeForKids: YouTube asks this of every upload.
 */
export type PostDetails = { hashtags: string[]; youtubeTitle: string; coverMs?: number; madeWithAi: boolean; shareToFeed: boolean; madeForKids: boolean };
/** prompt: what an AI-made video was asked to show, kept to help write its description. */
/** links: the live post on each social the app published it to. */
export type TextAnimation = 'fade' | 'pop' | 'slide' | 'typewriter' | 'none';
export type TextPosition = 'top' | 'middle' | 'bottom';
export type TextSize = 'small' | 'medium' | 'large';
export type TextFont = 'sans' | 'serif' | 'display';
export type TextColor = 'white' | 'warm' | 'gold';
/** One text on a video, shown from start to end (seconds). */
export type TextOverlay = { id: string; text: string; start: number; end: number; animation: TextAnimation; position: TextPosition; size: TextSize; style: 'outline' | 'box'; font?: TextFont; color?: TextColor };
/** How a video with text was made: the video without text and the texts, so the text can be changed again later. */
export type TextEdit = { sourcePath: string; sourceVideoId?: string; overlays: TextOverlay[]; direction?: string };
/** One saved inspirational quote in a brand's phrase bank. */
export type InspirationalPhrase = {
  id: string;
  /** Main quote text (or Beat 2 payoff when hook is present). */
  text: string;
  /** Optional Beat 1 short hook shown before the quote (2-beat Hook -> Payoff pacing). */
  hook?: string;
  /** Optional mood/theme tag, e.g. "kindness", "focus", "morning". */
  tag?: string;
  /** Optional ready-to-post caption & hashtags generated alongside the phrase. */
  caption?: string;
  hashtags?: string[];
  starred?: boolean;
  /** Optional base video file path on this PC chosen specifically for this phrase. */
  clip?: string;
  /** ID of the rendered library Video created from this phrase, once rendered & queued. */
  videoId?: string;
  createdAt: number;
};
export type InspirationalPacing = 'two-beat' | 'mix' | 'single';
/** Saved typography, pacing, and anti-duplicate preset for a brand's Inspirationals. */
export type InspirationalStyle = {
  position: TextPosition;
  size: TextSize;
  style: 'outline' | 'box';
  animation: TextAnimation;
  font: TextFont;
  color: TextColor;
  /** Apply subtle per-render zoom/crop/flip/speed/trim/color variation to avoid duplicate-footage throttling. */
  autoVary: boolean;
  /** Show Hook (Beat 1) -> Quote (Beat 2) when a phrase has a hook. */
  twoBeat: boolean;
  /** Grok generation pacing mode: 'two-beat' (default), 'mix' (both 1-beat & 2-beat), or 'single'. */
  pacing?: InspirationalPacing;
  /** Show TikTok/Reels/Shorts UI safe-zone guides in the live preview. */
  showSafeZone: boolean;
};
/** One brand's Inspirationals studio: phrase bank, base clip pool, rotating music tracks, and preset. */
export type BrandInspirationals = {
  brandId: string;
  /** Brand vibe / topic guidance for Grok phrase generation. */
  direction: string;
  /** Category where rendered Inspirational videos are saved (auto-created "Inspirationals" if unset). */
  categoryId?: string;
  /** Base background video file paths on this PC (1 or more; rotated so clips never repeat back-to-back). */
  baseClips: string[];
  /** Optional background music file paths on this PC (.mp3/.wav/.m4a/.ogg/.aac), rotated across renders. */
  audioTracks: string[];
  /** Background music volume (0 to 1, default 0.35). */
  audioVolume: number;
  style: InspirationalStyle;
  phrases: InspirationalPhrase[];
};
export type Video = { id: string; brandId: string; categoryId: string; title: string; mediaSource: string; caption: string; posted: Platform[]; createdAt: number; generation?: VideoGeneration; details?: PostDetails; prompt?: string; links?: Partial<Record<Platform, string>>; /** When it went up on each social (ms), for the post queue's daily limit. Absent on posts recorded before 0.37.0. */ postedAt?: Partial<Record<Platform, number>>; /** Its Ayrshare post on each social. */ scheduled?: Partial<Record<Platform, AyrsharePost>>; /** Its file uploaded to Ayrshare, reused by every social. */ media?: UploadedVideo; /** The series this video is an episode of, and which part (1 is the first). */ seriesId?: string; episode?: number; /** Set on a video made with the text editor. */ textEdit?: TextEdit; /** Set on a video rendered from a brand's Inspirational phrase bank. */ inspirationalId?: string; /** Base background clip path used to render this video, so the queue avoids back-to-back repeats. */ baseClip?: string; /** Optional manual queue priority (lower goes first). */ queueOrder?: number };
/**
 * A video's post on one social through Ayrshare. at: when it goes (or went) out, in ms. state: scheduled
 * (waiting in Ayrshare), posted, or failed (error says why; it waits for Retry).
 */
export type AyrsharePost = { id: string; at: number; state: 'scheduled' | 'posted' | 'failed'; error?: string };
/** A video file uploaded to Ayrshare: its URL, when (ms), and how many days Ayrshare keeps it. */
export type UploadedVideo = { url: string; at: number; keepDays: number; /** The file it was uploaded from, so a changed file is uploaded again. */ source?: string };
/** Content type preference for one daily posting slot. */
export type SlotContent = 'any' | 'inspirational' | 'story' | 'video';
/** How posting runs: whether the queue schedules by itself, times of day (HH:MM, local), active days, and per-slot content mix. */
export type PostingSettings = {
  autoSchedule: boolean;
  times: string[];
  /** Active days of week (0 = Sun .. 6 = Sat). Omit or all 7 = every day. */
  days?: number[];
  /** Optional content-type preference matching each time in `times` (aligned by index). */
  slotKinds?: SlotContent[];
  /** Avoid scheduling two videos rendered from the same base clip back-to-back (default true). */
  avoidSameClipInRow?: boolean;
};
/**
 * A recurring character of a series. imageFile is its reference picture (a brand pictures file name, so
 * it syncs); it goes to the video source with every episode so the character looks the same each time.
 */
export type SeriesCharacter = { id: string; name: string; description: string; imageFile?: string };
/** One part of a series: what happens (summary), its script, what the video source is asked to show, and its caption. */
export type SeriesEpisode = { id: string; number: number; title: string; summary: string; script?: string; videoPrompt?: string; caption?: string };
/**
 * A story told across several videos, posted in order as "Part N of M". Grok writes the story bible,
 * the episode arc and each script; the video source makes the clips (sourceId, or the active source when unset).
 * Its videos live in categoryId of its brand, linked back by Video.seriesId and Video.episode.
 */
export type Series = {
  id: string; brandId: string; categoryId: string; title: string; premise: string;
  /** The story bible: world, tone, rules and where the story is going. Every script is written from it. */
  bible: string;
  /** The complete editable narrative behind the series, absent on older series. */
  story?: string;
  /** The visual look every clip shares, e.g. "soft pastel 3D animation". */
  style?: string;
  characters: SeriesCharacter[]; episodes: SeriesEpisode[];
  sourceId?: string; aspectRatio: string; duration: number; createdAt: number;
};
/** Keepsake "How we started" story: the company's first inspirational video, date, and founder's reminder. */
export type OriginStory = {
  /** Optional Day One date (YYYY-MM-DD); falls back to the pinned video's creation date. */
  startedAt?: string;
  /** Pinned library video ID; when unset, the earliest inspirational video is featured automatically. */
  videoId?: string;
  /** Optional local video file path on this PC if the keepsake clip is not in the library. */
  videoPath?: string;
  /** Optional custom Beat 1 hook override for the Day One card. */
  hook?: string;
  /** Optional custom quote override for the Day One card. */
  quote?: string;
  /** Founder's reminder / "Why we started" note. */
  note?: string;
};
export type Workspace = { businessName: string; brands: Brand[]; accounts: Account[]; channels: Channel[]; categories?: VideoCategory[]; videos?: Video[]; series?: Series[]; inspirationals?: BrandInspirationals[]; posting?: PostingSettings; origin?: OriginStory };
export const EMPTY_WORKSPACE: Workspace = { businessName: '', brands: [], accounts: [], channels: [] };
export const PLATFORMS: { id: Platform; name: string; description: string; color: string; mark: string; postLabel: string }[] = [
  { id: 'instagram', name: 'Instagram', description: 'Photos, reels & stories', color: '#fa5a8d', mark: '◎', postLabel: 'Open Instagram' },
  { id: 'tiktok', name: 'TikTok', description: 'Short-form video', color: '#44dfd4', mark: '♪', postLabel: 'Open TikTok Studio' },
  { id: 'youtube', name: 'YouTube', description: 'Videos, shorts & channels', color: '#ff5e66', mark: '▶', postLabel: 'Open YouTube Studio' },
  { id: 'x', name: 'X', description: 'Posts & conversations', color: '#ececf1', mark: '𝕏', postLabel: 'Open X' },
  { id: 'facebook', name: 'Facebook', description: 'Reels', color: '#4c8dff', mark: 'f', postLabel: 'Open Facebook' },
];
export function getPlatform(id: Platform) { return PLATFORMS.find((platform) => platform.id === id)!; }
export function accountCountLabel(count: number) { return `${count} ${count === 1 ? 'account' : 'accounts'}`; }
export function normalizeHandle(value: string) { return value.trim().replace(/^@+/, ''); }
export function createAccount(platform: Platform, label: string, handle: string, status: Account['status'], notes: string): Account {
  return { id: crypto.randomUUID(), platform, label: label.trim(), handle: normalizeHandle(handle), status, notes: notes.trim() };
}
