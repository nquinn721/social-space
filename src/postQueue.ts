import { PLATFORMS, type Platform, type PostingSettings, type SlotContent, type Video, type Workspace } from './model';
import { linkedStatuses, type SocialStatus } from './brandStatus';
import { detailProblems } from './postDetails';
import { isLocalVideo } from './videoFileService';

/**
 * The post queue: every finished video of a brand waits its turn locally (unlimited),
 * oldest first (or manual queueOrder, keeping a series' parts in order), and goes to Ayrshare
 * scheduled into the next free time slot: at most DAILY_LIMIT a day per account, respecting
 * active days of the week, per-slot content mix (Any / Inspirational / Story / Regular), and
 * back-to-back base clip avoidance. Social Space automatically schedules up to HORIZON_DAYS ahead
 * and keeps refilling new days while open.
 */
export const DAILY_LIMIT = 3;
export const DEFAULT_POSTING: PostingSettings = { autoSchedule: true, times: ['09:00', '13:00', '18:00'] };
export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const SLOT_CONTENT_OPTIONS: { id: SlotContent; label: string }[] = [
  { id: 'any', label: 'Any' },
  { id: 'inspirational', label: 'Inspirational' },
  { id: 'story', label: 'Story' },
  { id: 'video', label: 'Regular' },
];
/** Posts are never scheduled closer than this to now, so there is time to upload. */
export const LEAD_MS = 15 * 60_000;
/** Ayrshare keeps uploads 90 days at most; posts are scheduled at most this far ahead, the rest wait here. */
export const HORIZON_DAYS = 21;
const DAY = 86_400_000;

export const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isSlotContent = (value: unknown): value is SlotContent =>
  value === 'any' || value === 'inspirational' || value === 'story' || value === 'video';

export function postingSettings(workspace: Workspace): PostingSettings {
  const saved = workspace.posting;
  const rawTimes = saved?.times ?? [];
  const rawKinds = saved?.slotKinds ?? [];
  const pairs: { time: string; kind: SlotContent }[] = [];
  const seen = new Set<string>();
  rawTimes.forEach((time, index) => {
    if (!isTime(time) || seen.has(time)) return;
    seen.add(time);
    pairs.push({ time, kind: isSlotContent(rawKinds[index]) ? rawKinds[index] : 'any' });
  });
  pairs.sort((a, b) => a.time.localeCompare(b.time));
  const kept = pairs.slice(0, DAILY_LIMIT);
  const times = kept.length ? kept.map((item) => item.time) : DEFAULT_POSTING.times;
  const slotKinds = kept.length ? kept.map((item) => item.kind) : [];
  const hasMix = slotKinds.some((kind) => kind !== 'any');
  const rawDays = [...new Set((saved?.days ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);
  const customDays = rawDays.length > 0 && rawDays.length < 7 ? rawDays : undefined;
  return {
    autoSchedule: saved?.autoSchedule ?? DEFAULT_POSTING.autoSchedule,
    times,
    ...(customDays ? { days: customDays } : {}),
    ...(hasMix ? { slotKinds } : {}),
    ...(saved?.avoidSameClipInRow === false ? { avoidSameClipInRow: false } : {}),
  };
}

/** Whether posts are allowed on the weekday of `day` (local midnight timestamp). */
export function isActiveDay(day: number, days?: number[]): boolean {
  if (!days || days.length === 0 || days.length >= 7) return true;
  return days.includes(new Date(day).getDay());
}

/** Content category of a video for slot-mixing rules. */
export function videoContentKind(video: Pick<Video, 'inspirationalId' | 'seriesId'>): Exclude<SlotContent, 'any'> {
  if (video.inspirationalId) return 'inspirational';
  if (video.seriesId) return 'story';
  return 'video';
}

/**
 * The socials a brand posts to, in platform order: when Ayrshare statuses are given, uses the socials
 * linked on Ayrshare; otherwise falls back to saved accounts or socials with video history.
 */
export function brandSocials(workspace: Workspace, brandId: string, statuses?: SocialStatus[]): Platform[] {
  if (statuses) return linkedStatuses(statuses).map((status) => status.platform);
  const videos = (workspace.videos ?? []).filter((video) => video.brandId === brandId);
  return PLATFORMS.map((platform) => platform.id).filter((platform) =>
    workspace.accounts.some((account) => account.brandId === brandId && account.platform === platform)
    || videos.some((video) => video.posted.includes(platform) || Boolean(video.scheduled?.[platform])));
}

/** Local midnight of the day `now` falls in. */
export function dayStart(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}
/** The local time `time` (HH:MM) on the day that starts at `day`. */
function at(day: number, time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date(day);
  date.setHours(hours, minutes, 0, 0);
  return date.getTime();
}
const nextDay = (day: number) => dayStart(day + DAY + 3_600_000);

/** Whether a video is on its way to a social or already there: posted, or scheduled in Ayrshare. */
export function isScheduled(video: Video, platform: Platform): boolean {
  return video.scheduled?.[platform]?.state === 'scheduled';
}
export function isFailed(video: Video, platform: Platform): boolean {
  return !video.posted.includes(platform) && video.scheduled?.[platform]?.state === 'failed';
}
const taken = (video: Video, platform: Platform) => video.posted.includes(platform) || isScheduled(video, platform) || isFailed(video, platform);

/** Whether a video is finished and its post details fit the target socials. */
export function readyToPost(video: Video, socials: Platform[]): boolean {
  return !video.generation && isLocalVideo(video.mediaSource) && detailProblems(video, socials).length === 0;
}

/** Manual queueOrder first (when set), then oldest first; parts of one series always stay in episode order. */
export function queueOrder(videos: Video[]): Video[] {
  const sorted = [...videos].sort((a, b) => {
    const aOrder = a.queueOrder ?? Number.MAX_SAFE_INTEGER;
    const bOrder = b.queueOrder ?? Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });
  const bySeries = new Map<string, Video[]>();
  for (const video of sorted) if (video.seriesId && video.episode) bySeries.set(video.seriesId, [...(bySeries.get(video.seriesId) ?? []), video]);
  for (const parts of bySeries.values()) parts.sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
  const used = new Map<string, number>();
  return sorted.map((video) => {
    if (!video.seriesId || !video.episode) return video;
    const index = used.get(video.seriesId) ?? 0;
    used.set(video.seriesId, index + 1);
    return bySeries.get(video.seriesId)![index];
  });
}

/** Assigns explicit sequential queueOrder values to a brand's waiting videos after manual reordering. */
export function reorderBrandQueue(workspace: Workspace, brandId: string, orderedVideoIds: string[]): Workspace {
  const rank = new Map(orderedVideoIds.map((id, index) => [id, index + 1]));
  const videos = (workspace.videos ?? []).map((video) =>
    video.brandId === brandId && rank.has(video.id) ? { ...video, queueOrder: rank.get(video.id) } : video);
  return { ...workspace, videos };
}

/**
 * What still has to be scheduled on one social of a brand, in posting order. A series part whose earlier
 * part isn't posted or scheduled there yet can't go, and neither can anything of that series after it.
 */
export function waitingFor(workspace: Workspace, brandId: string, platform: Platform, socials?: Platform[]): Video[] {
  const targets = socials ?? [platform];
  const videos = workspace.videos ?? [];
  const waiting = queueOrder(videos.filter((video) => video.brandId === brandId && !taken(video, platform) && readyToPost(video, targets)));
  const ahead = new Set<string>();
  return waiting.filter((video) => {
    if (video.seriesId && video.episode) {
      for (let number = 1; number < video.episode; number++) {
        const part = videos.find((item) => item.seriesId === video.seriesId && item.episode === number);
        if (!part || (!part.posted.includes(platform) && !isScheduled(part, platform) && !ahead.has(part.id))) return false;
      }
    }
    ahead.add(video.id);
    return true;
  });
}

/** Videos of a brand not ready for the queue yet: still being made, without a file, or with details to fix. */
export function notReady(workspace: Workspace, brandId: string, socials?: Platform[]): Video[] {
  const targets = socials ?? brandSocials(workspace, brandId);
  if (targets.length === 0) return [];
  return (workspace.videos ?? []).filter((video) => video.brandId === brandId && targets.some((platform) => !video.posted.includes(platform)) && !readyToPost(video, targets));
}

/** Every time a social of the brand has a post: went up (postedAt) or scheduled in Ayrshare. */
export function usedSlots(workspace: Workspace, brandId: string, platform: Platform): number[] {
  const times: number[] = [];
  for (const video of workspace.videos ?? []) {
    if (video.brandId !== brandId) continue;
    const post = video.scheduled?.[platform];
    if (post?.state === 'scheduled') times.push(post.at);
    else if (video.posted.includes(platform) && video.postedAt?.[platform] !== undefined) times.push(video.postedAt[platform]!);
  }
  return times.sort((a, b) => a - b);
}

/**
 * Next free slot (timestamp + daily slot index), respecting active days of week, daily limit,
 * LEAD_MS, and `after`. Returns null if none found within the scan window.
 */
export function nextSlotEntry(used: number[], times: string[], now: number, after = 0, days?: number[]): { at: number; index: number } | null {
  const from = Math.max(now + LEAD_MS, after + 1);
  for (let day = dayStart(from), tries = 0; tries < 800; day = nextDay(day), tries++) {
    if (!isActiveDay(day, days)) continue;
    const end = nextDay(day);
    const count = used.filter((time) => time >= day && time < end).length;
    if (count >= DAILY_LIMIT) continue;
    for (let index = 0; index < times.length; index++) {
      const time = at(day, times[index]);
      if (time >= from && !used.includes(time)) return { at: time, index };
    }
  }
  return null;
}

/**
 * The next free time for a post on one account: one of the day's posting times, later than `after` and
 * than now plus LEAD_MS, on an active day with fewer than DAILY_LIMIT posts, and not a time already used.
 */
export function nextSlot(used: number[], times: string[], now: number, after = 0, days?: number[]): number {
  return nextSlotEntry(used, times, now, after, days)?.at ?? Infinity;
}

function lastBaseClipOn(workspace: Workspace, brandId: string, platform: Platform): string | undefined {
  let bestAt = -1;
  let clip: string | undefined;
  for (const video of workspace.videos ?? []) {
    if (video.brandId !== brandId || !video.baseClip) continue;
    const post = video.scheduled?.[platform];
    const time = post?.state === 'scheduled' ? post.at : video.posted.includes(platform) ? (video.postedAt?.[platform] ?? video.createdAt) : -1;
    if (time > bestAt) { bestAt = time; clip = video.baseClip; }
  }
  return clip;
}

export type PlannedPost = { brandId: string; platform: Platform; videoId: string; at: number };
/**
 * Where each waiting video of the brand goes next on each social that can post, in order, up to
 * HORIZON_DAYS ahead. Respects active days of week, per-slot content mix, series episode order,
 * and back-to-back base clip avoidance.
 */
export function planSchedule(workspace: Workspace, brandId: string, platforms: Platform[], now = Date.now(), horizonDays = HORIZON_DAYS): PlannedPost[] {
  const settings = postingSettings(workspace);
  const { times, days } = settings;
  const slotKinds = times.map((_, index) => settings.slotKinds?.[index] ?? 'any');
  const avoidRepeatClip = settings.avoidSameClipInRow !== false;
  const deadline = now + horizonDays * DAY;
  const plan: PlannedPost[] = [];
  const allBrandVideos = (workspace.videos ?? []).filter((video) => video.brandId === brandId);

  for (const platform of platforms) {
    const used = usedSlots(workspace, brandId, platform);
    let after = Math.max(0, ...allBrandVideos.filter((video) => isScheduled(video, platform)).map((video) => video.scheduled![platform]!.at));
    const remaining = [...waitingFor(workspace, brandId, platform, platforms)];
    const placedIds = new Set<string>();
    let lastClip = lastBaseClipOn(workspace, brandId, platform);

    const seriesReady = (video: Video): boolean => {
      if (!video.seriesId || !video.episode) return true;
      for (let number = 1; number < video.episode; number++) {
        const part = allBrandVideos.find((item) => item.seriesId === video.seriesId && item.episode === number);
        if (!part || (!part.posted.includes(platform) && !isScheduled(part, platform) && !placedIds.has(part.id))) return false;
      }
      return true;
    };

    while (remaining.length > 0) {
      // Stop if none of the remaining videos can match any configured slot kind.
      if (!remaining.some((video) => slotKinds.some((kind) => kind === 'any' || kind === videoContentKind(video)))) break;
      const entry = nextSlotEntry(used, times, now, after, days);
      if (!entry || entry.at > deadline) break;
      const wantKind = slotKinds[entry.index] ?? 'any';
      const candidates = remaining.filter((video) => (wantKind === 'any' || videoContentKind(video) === wantKind) && seriesReady(video));
      if (candidates.length === 0) {
        // Leave this typed slot open for its kind and move to the next slot.
        after = entry.at;
        continue;
      }
      const chosen = (avoidRepeatClip && lastClip ? candidates.find((video) => !video.baseClip || video.baseClip !== lastClip) : undefined) ?? candidates[0];
      plan.push({ brandId, platform, videoId: chosen.id, at: entry.at });
      placedIds.add(chosen.id);
      remaining.splice(remaining.indexOf(chosen), 1);
      used.push(entry.at);
      after = entry.at;
      if (chosen.baseClip) lastClip = chosen.baseClip;
    }
  }
  return plan;
}

/** Posts on a social of the brand that went up today, or are scheduled for today. */
export function todayCount(workspace: Workspace, brandId: string, platform: Platform, now = Date.now()): number {
  const start = dayStart(now);
  const end = nextDay(start);
  return usedSlots(workspace, brandId, platform).filter((time) => time >= start && time < end).length;
}

export type QueueLane = {
  brandId: string; platform: Platform; status: SocialStatus;
  /** Waiting to be scheduled, in order. */
  waiting: Video[];
  /** Scheduled in Ayrshare, soonest first. */
  scheduled: Video[];
  /** Ayrshare couldn't post these; they wait for Retry. */
  failed: Video[];
  /** Posts today (up or scheduled), of DAILY_LIMIT. */
  today: number;
  /** When the last waiting video would go out at DAILY_LIMIT a day, or null when nothing waits. */
  lastAt: number | null;
};

/** Each linked (or active) social of a brand in the queue. */
export function brandLanes(workspace: Workspace, brandId: string, statuses: SocialStatus[], now = Date.now()): QueueLane[] {
  const videos = (workspace.videos ?? []).filter((video) => video.brandId === brandId);
  const linked = linkedStatuses(statuses).map((status) => status.platform);
  const platforms = PLATFORMS.map((item) => item.id).filter((platform) =>
    linked.includes(platform) || videos.some((video) => isScheduled(video, platform) || isFailed(video, platform)));
  const targets = linked.length ? linked : platforms;
  return platforms.map((platform) => {
    const status = statuses.find((item) => item.platform === platform)!;
    const waiting = status.canPost ? waitingFor(workspace, brandId, platform, targets) : [];
    const scheduled = videos.filter((video) => isScheduled(video, platform)).sort((a, b) => a.scheduled![platform]!.at - b.scheduled![platform]!.at);
    const failed = videos.filter((video) => isFailed(video, platform));
    const plan = status.canPost ? planSchedule(workspace, brandId, [platform], now, 3650).filter((item) => item.platform === platform) : [];
    return { brandId, platform, status, waiting, scheduled, failed, today: todayCount(workspace, brandId, platform, now), lastAt: plan.length ? plan[plan.length - 1].at : null };
  }).filter((lane) => Boolean(lane.status));
}

/** "today 1:00 PM", "tomorrow 9:00 AM", "Fri, Nov 28, 6:00 PM". */
export function whenLabel(time: number, now = Date.now()): string {
  const clock = new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((dayStart(time) - dayStart(now)) / DAY);
  if (days === 0) return `today ${clock}`;
  if (days === 1) return `tomorrow ${clock}`;
  if (days === -1) return `yesterday ${clock}`;
  return new Date(time).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
