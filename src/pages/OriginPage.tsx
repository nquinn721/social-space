import { useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { Calendar, Check, ExternalLink, Film, FolderOpen, Heart, Pencil, Sparkles, X } from 'lucide-react';
import { getPlatform, PLATFORMS, type OriginStory, type Platform, type Video, type Workspace } from '../model';
import { BrandMark, PageHeader, errorText } from '../ui';
import { useResults } from '../useResults';
import { useNow } from '../useNow';
import { compact } from '../results';
import { chooseVideoFile, isLocalVideo, openVideoFile, showVideoInFolder, videoPreviewUrl } from '../videoFileService';
import '../origin.css';

type BrandTab = 'content' | 'series' | 'inspirationals' | 'schedule' | 'results' | 'accounts';

type Props = {
  workspace: Workspace;
  loaded: boolean;
  busy: boolean;
  onSave: (next: Workspace, message: string) => Promise<boolean | undefined>;
  onOpenBrand: (brandId: string, tab?: BrandTab) => void;
};

const DAY_MS = 86_400_000;

/** Picks the keepsake Day One video: explicitly pinned first, else earliest inspirational video, else earliest video. */
export function findOriginVideo(workspace: Workspace): Video | undefined {
  const videos = workspace.videos ?? [];
  if (workspace.origin?.videoId) {
    const pinned = videos.find((video) => video.id === workspace.origin?.videoId);
    if (pinned) return pinned;
  }
  const byAge = (a: Video, b: Video) => (a.createdAt || Number.MAX_SAFE_INTEGER) - (b.createdAt || Number.MAX_SAFE_INTEGER);
  const inspirationals = videos.filter((video) => Boolean(video.inspirationalId)).sort(byAge);
  if (inspirationals.length > 0) return inspirationals[0];
  return [...videos].sort(byAge)[0];
}

function parseIsoDay(value?: string): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIsoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

function journeyLabel(started: Date, now: number): string {
  const startMidnight = new Date(started.getFullYear(), started.getMonth(), started.getDate()).getTime();
  const today = new Date(now);
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const days = Math.max(0, Math.round((todayMidnight - startMidnight) / DAY_MS));
  if (days === 0) return 'Day 1 · Today';
  if (days === 1) return 'Day 2 · 1 day since launch';
  if (days < 30) return `Day ${days + 1} · ${days} days in`;
  const months = Math.floor(days / 30);
  if (days < 365) return `Day ${days + 1} · ${months} ${months === 1 ? 'month' : 'months'} in`;
  const years = Math.floor(days / 365);
  return `Day ${days + 1} · ${years}+ ${years === 1 ? 'year' : 'years'} in`;
}

function filenameOf(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/**
 * "How we started" keepsake page: celebrates the company's Day One inspirational video,
 * its quote, an editable founder's reminder, and how far the workspace has grown since.
 */
export default function OriginPage({ workspace, loaded, busy, onSave, onOpenBrand }: Props) {
  const now = useNow();
  const results = useResults();
  const origin = workspace.origin;
  const video = useMemo(() => findOriginVideo(workspace), [workspace]);
  const brand = video ? workspace.brands.find((item) => item.id === video.brandId) : workspace.brands[0];
  const category = video ? (workspace.categories ?? []).find((item) => item.id === video.categoryId) : undefined;
  const linkedPhrase = useMemo(() => {
    if (!video?.inspirationalId) return undefined;
    const bank = (workspace.inspirationals ?? []).find((item) => item.brandId === video.brandId);
    return bank?.phrases.find((item) => item.id === video.inspirationalId);
  }, [video, workspace.inspirationals]);

  const overlays = video?.textEdit?.overlays ?? [];
  const overlayHook = overlays.length >= 2 ? overlays[0]?.text : undefined;
  const overlayQuote = overlays.length >= 2
    ? overlays.slice(1).map((item) => item.text).join(' ')
    : overlays[0]?.text;

  const hook = origin?.hook?.trim() || linkedPhrase?.hook?.trim() || overlayHook?.trim() || '';
  const quote = origin?.quote?.trim() || linkedPhrase?.text?.trim() || overlayQuote?.trim() || video?.title?.trim() || '';
  const caption = video?.caption?.trim() || linkedPhrase?.caption?.trim() || '';
  const hashtags = video?.details?.hashtags?.length ? video.details.hashtags : (linkedPhrase?.hashtags ?? []);

  const startedDate = useMemo(() => {
    const custom = parseIsoDay(origin?.startedAt);
    if (custom) return custom;
    if (video?.createdAt) return new Date(video.createdAt);
    return null;
  }, [origin?.startedAt, video?.createdAt]);

  const companyName = workspace.businessName.trim() || 'our company';
  const defaultNote = `Every big thing starts small — one clip, one honest quote, and the courage to hit post. Come back here anytime to remember day one of ${companyName}.`;
  const note = origin?.note?.trim() || defaultNote;

  const platformBadges = useMemo(() => {
    if (!video) return [] as { platform: Platform; state: 'posted' | 'scheduled' }[];
    const list: { platform: Platform; state: 'posted' | 'scheduled' }[] = [];
    for (const item of PLATFORMS) {
      if (video.posted.includes(item.id) || video.scheduled?.[item.id]?.state === 'posted') {
        list.push({ platform: item.id, state: 'posted' });
      } else if (video.scheduled?.[item.id]?.state === 'scheduled') {
        list.push({ platform: item.id, state: 'scheduled' });
      }
    }
    return list;
  }, [video]);

  // Resolve playable preview URL: custom path -> video local file -> hosted Ayrshare URL.
  const localFilePath = (origin?.videoPath && isLocalVideo(origin.videoPath) ? origin.videoPath : '')
    || (video?.mediaSource && isLocalVideo(video.mediaSource) ? video.mediaSource : '');
  const remoteFallbackUrl = (origin?.videoPath && !isLocalVideo(origin.videoPath) ? origin.videoPath : '')
    || (video?.mediaSource && !isLocalVideo(video.mediaSource) ? video.mediaSource : '')
    || video?.media?.url
    || '';

  const [previewUrl, setPreviewUrl] = useState('');
  const [playerError, setPlayerError] = useState('');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let alive = true;
    setPlayerError('');
    async function loadPreview() {
      if (localFilePath && isTauri()) {
        try {
          const url = await videoPreviewUrl(localFilePath);
          if (alive) { setPreviewUrl(url); return; }
        } catch {
          // Local file may live on another synced PC; fall back to remote URL when available.
        }
      }
      if (alive) setPreviewUrl(remoteFallbackUrl);
    }
    void loadPreview();
    return () => { alive = false; };
  }, [localFilePath, remoteFallbackUrl]);

  // Inline story editor state.
  const [editing, setEditing] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [draftVideoId, setDraftVideoId] = useState('');
  const [draftVideoPath, setDraftVideoPath] = useState('');
  const [draftHook, setDraftHook] = useState('');
  const [draftQuote, setDraftQuote] = useState('');
  const [draftNote, setDraftNote] = useState('');

  function openEditor() {
    setDraftDate(origin?.startedAt ?? (startedDate ? toIsoDay(startedDate) : toIsoDay(new Date(now))));
    setDraftVideoId(origin?.videoId ?? '');
    setDraftVideoPath(origin?.videoPath ?? '');
    setDraftHook(origin?.hook ?? '');
    setDraftQuote(origin?.quote ?? '');
    setDraftNote(origin?.note ?? '');
    setActionError('');
    setEditing(true);
  }

  async function pickArchivedFile() {
    setActionError('');
    try {
      const picked = await chooseVideoFile();
      if (picked) setDraftVideoPath(picked);
    } catch (reason) {
      setActionError(errorText(reason));
    }
  }

  async function saveStory() {
    const nextOrigin: OriginStory = {};
    if (draftDate.trim()) nextOrigin.startedAt = draftDate.trim();
    if (draftVideoId.trim()) nextOrigin.videoId = draftVideoId.trim();
    if (draftVideoPath.trim()) nextOrigin.videoPath = draftVideoPath.trim();
    if (draftHook.trim()) nextOrigin.hook = draftHook.trim();
    if (draftQuote.trim()) nextOrigin.quote = draftQuote.trim();
    if (draftNote.trim()) nextOrigin.note = draftNote.trim();
    const ok = await onSave({ ...workspace, origin: Object.keys(nextOrigin).length ? nextOrigin : undefined }, 'Origin story saved.');
    if (ok) setEditing(false);
  }

  // Milestone totals ("How far we've come").
  const stats = useMemo(() => {
    const videos = workspace.videos ?? [];
    const inspirationalVideos = videos.filter((item) => Boolean(item.inspirationalId)).length;
    const savedQuotes = (workspace.inspirationals ?? []).reduce((sum, item) => sum + item.phrases.length, 0);
    let postedPosts = 0;
    let scheduledPosts = 0;
    for (const item of videos) {
      const done = new Set<Platform>(item.posted);
      for (const [platform, entry] of Object.entries(item.scheduled ?? {})) {
        if (entry?.state === 'posted') done.add(platform as Platform);
        else if (entry?.state === 'scheduled') scheduledPosts += 1;
      }
      postedPosts += done.size;
    }
    const postResults = Object.values(results.posts);
    const totalViews = postResults.reduce((sum, item) => sum + (item.views ?? 0), 0);
    const totalLikes = postResults.reduce((sum, item) => sum + (item.likes ?? 0), 0);
    return {
      brands: workspace.brands.length,
      videos: videos.length,
      inspirationalVideos,
      savedQuotes,
      postedPosts,
      scheduledPosts,
      totalViews,
      totalLikes,
    };
  }, [workspace, results.posts]);

  const sortedVideos = useMemo(
    () => [...(workspace.videos ?? [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    [workspace.videos],
  );

  return <>
    <PageHeader
      eyebrow={workspace.businessName.trim() ? `${workspace.businessName.trim()} · Day one` : 'Origin story'}
      title="How we started"
      description="A keepsake of our very first inspirational video and a reminder of how we started this company."
      actions={<>
        {brand && <button type="button" className="outline-button" onClick={() => onOpenBrand(brand.id, 'inspirationals')}><Sparkles size={15}/> Open {brand.name}</button>}
        {!editing && <button type="button" className="primary-button" disabled={!loaded || busy} onClick={openEditor}><Pencil size={15}/> Edit story</button>}
      </>}
    />

    {actionError && <div className="error-message" role="alert">{actionError}</div>}

    <section className="card origin-hero" aria-label="Our first video">
      <div className="origin-player-col">
        <div className="origin-frame">
          {previewUrl && !playerError ? (
            <video
              key={previewUrl}
              className="origin-video"
              src={previewUrl}
              controls
              playsInline
              loop
              preload="metadata"
              onError={() => {
                if (previewUrl !== remoteFallbackUrl && remoteFallbackUrl) setPreviewUrl(remoteFallbackUrl);
                else setPlayerError('Could not play this file in the preview.');
              }}
            />
          ) : (
            <div className="origin-poster" aria-label="First video poster">
              <span className="origin-poster-badge"><Heart size={13}/> Day one</span>
              {hook && <p className="origin-poster-hook">{hook}</p>}
              <p className="origin-poster-quote">{quote || 'Render your first inspirational video to feature it here.'}</p>
              {brand && <span className="origin-poster-brand">{brand.name}</span>}
            </div>
          )}
        </div>
        {localFilePath && (
          <div className="origin-player-actions">
            <button type="button" className="outline-button small-button" onClick={() => openVideoFile(localFilePath).catch((reason) => setActionError(errorText(reason)))}>
              <ExternalLink size={13}/> Open in player
            </button>
            <button type="button" className="ghost-button small-button" onClick={() => showVideoInFolder(localFilePath).catch((reason) => setActionError(errorText(reason)))}>
              <FolderOpen size={13}/> Show file
            </button>
          </div>
        )}
      </div>

      <div className="origin-story-col">
        <div className="origin-meta-row">
          {startedDate && <span className="origin-pill accent"><Calendar size={12}/> {formatDay(startedDate)}</span>}
          {startedDate && <span className="origin-pill">{journeyLabel(startedDate, now)}</span>}
          {brand && <span className="origin-pill"><Film size={12}/> {[brand.name, category?.name].filter(Boolean).join(' · ')}</span>}
        </div>

        <div className="origin-quote-card">
          <span className="origin-quote-eyebrow">Our first inspirational video</span>
          {hook && <p className="origin-quote-hook">{hook}</p>}
          <blockquote className="origin-quote-text">
            {quote ? `“${quote}”` : 'Your very first inspirational video will show up right here as soon as you render one.'}
          </blockquote>
          {caption && <p className="origin-caption">{caption}</p>}
          {hashtags.length > 0 && (
            <div className="origin-tags">
              {hashtags.map((tag) => <span key={tag} className="origin-tag">{tag.startsWith('#') ? tag : `#${tag}`}</span>)}
            </div>
          )}
        </div>

        {platformBadges.length > 0 && (
          <div className="origin-platforms">
            <span className="origin-platforms-label">First went out on</span>
            <div className="origin-platform-list">
              {platformBadges.map(({ platform, state }) => (
                <span key={platform} className={`origin-platform-chip state-${state}`}>
                  <BrandMark platform={platform} small/>
                  <span>{getPlatform(platform).name}</span>
                  <small>{state === 'posted' ? 'Live' : 'Scheduled'}</small>
                </span>
              ))}
            </div>
          </div>
        )}

        {!editing ? (
          <div className="origin-note-block">
            <div className="origin-note-head">
              <h2><Heart size={15}/> Why we started</h2>
              <button type="button" className="text-button" disabled={!loaded || busy} onClick={openEditor}>Edit note</button>
            </div>
            <p className="origin-note-body">{note}</p>
          </div>
        ) : (
          <form className="origin-editor" onSubmit={(event) => { event.preventDefault(); void saveStory(); }}>
            <div className="origin-editor-grid">
              <label className="origin-field">
                <span>Day one date</span>
                <input type="date" value={draftDate} onChange={(event) => setDraftDate(event.target.value)}/>
              </label>
              <label className="origin-field">
                <span>Pinned video</span>
                <select value={draftVideoId} onChange={(event) => setDraftVideoId(event.target.value)}>
                  <option value="">Auto — first inspirational video</option>
                  {sortedVideos.map((item) => {
                    const b = workspace.brands.find((entry) => entry.id === item.brandId)?.name;
                    return <option key={item.id} value={item.id}>{[b, item.title || 'Untitled video'].filter(Boolean).join(' · ')}{item.inspirationalId ? ' (Inspirational)' : ''}</option>;
                  })}
                </select>
              </label>
            </div>

            <div className="origin-file-row">
              <span className="origin-file-label">
                Archived video file (optional): <strong>{draftVideoPath ? filenameOf(draftVideoPath) : 'Using pinned library video'}</strong>
              </span>
              <div className="origin-file-buttons">
                <button type="button" className="outline-button small-button" onClick={() => void pickArchivedFile()}>Pick a file…</button>
                {draftVideoPath && <button type="button" className="ghost-button small-button" onClick={() => setDraftVideoPath('')}><X size={13}/> Clear</button>}
              </div>
            </div>

            <div className="origin-editor-grid">
              <label className="origin-field">
                <span>Beat 1 hook (optional override)</span>
                <input type="text" placeholder={linkedPhrase?.hook || overlayHook || 'Leave blank to use video text'} value={draftHook} onChange={(event) => setDraftHook(event.target.value)}/>
              </label>
              <label className="origin-field">
                <span>Main quote (optional override)</span>
                <input type="text" placeholder={linkedPhrase?.text || overlayQuote || 'Leave blank to use video text'} value={draftQuote} onChange={(event) => setDraftQuote(event.target.value)}/>
              </label>
            </div>

            <label className="origin-field">
              <span>Why we started (your personal reminder)</span>
              <textarea rows={4} placeholder={defaultNote} value={draftNote} onChange={(event) => setDraftNote(event.target.value)}/>
            </label>

            <div className="origin-editor-actions">
              <button type="submit" className="primary-button" disabled={busy}><Check size={15}/> Save story</button>
              <button type="button" className="ghost-button" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </section>

    <section className="origin-milestones" aria-label="How far we have come">
      <div className="card-title">
        <div>
          <h2>How far we&apos;ve come</h2>
          <p>From that very first video to everything running in {companyName} today</p>
        </div>
      </div>
      <div className="stat-grid">
        <div className="stat">
          <span>Brands</span>
          <strong>{stats.brands}</strong>
          <small>{stats.brands === 1 ? 'Active brand in Social Space' : 'Active brands in Social Space'}</small>
        </div>
        <div className="stat">
          <span>Videos made</span>
          <strong>{stats.videos}</strong>
          <small>{stats.inspirationalVideos} inspirational · {stats.savedQuotes} quotes saved</small>
        </div>
        <div className="stat">
          <span>Posts published</span>
          <strong>{stats.postedPosts}</strong>
          <small>{stats.scheduledPosts ? `${stats.scheduledPosts} more scheduled ahead` : 'Across every linked social'}</small>
        </div>
        <div className="stat">
          <span>Views tracked</span>
          <strong>{stats.totalViews > 0 ? compact(stats.totalViews) : '—'}</strong>
          <small>{stats.totalViews > 0 ? `${compact(stats.totalLikes)} likes from Ayrshare` : 'Grows as posts go live'}</small>
        </div>
      </div>
    </section>
  </>;
}
