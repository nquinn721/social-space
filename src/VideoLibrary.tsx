import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { AlertCircle, CalendarClock, ChevronDown, ExternalLink, Film, FolderOpen, Loader2, Pencil, Play, Plus, RotateCcw, RotateCw, Send, Sparkles, Trash2, Type, X } from 'lucide-react';
import { getPlatform, PLATFORMS, type BrandInspirationals, type Platform, type PostDetails, type TextEdit, type Video, type VideoCategory, type Workspace } from './model';
import { BrandMark, errorText, PageHeader } from './ui';
import { ASPECT_RATIOS, PROVIDERS } from './videoProviders';
import { DESKTOP_ONLY, listVideoSources, type SourcesState } from './videoSourcesService';
import { useVideoGenerations } from './useVideoGenerations';
import { chooseVideoFile, isLocalVideo, openVideoFile, showVideoInFolder, videoPreviewUrl } from './videoFileService';
import { AI_TAG, detailProblems, detailsOf, madeInApp, formatMs, newPost, hashtagText, LIMITS, parseHashtags, postText, startingPost, STAGES, videoStage, YOUTUBE_TITLE_LIMIT, type Stage } from './postDetails';
import { cachedPostSuggestion, suggestPost, type PostSuggestion } from './assistant/postSuggest';
import { GhostInput, GhostTextarea } from './GhostText';
import { useConfirm } from './ConfirmDialog';
import PartnerReviewControls from './PartnerReviewControls';
import { linkedStatuses, progressLabel, useBrandStatuses, videoProgress, type SocialStatus, type Tone } from './brandStatus';
import { earlierPartMissing, videoPartLabel, waitingOnEarlierPart } from './series';
import { postingSettings, whenLabel } from './postQueue';
import { useAyrshare } from './useAyrshare';
import { openPostLink } from './ayrshareService';
import VideoIdeasDialog from './VideoIdeasDialog';
import VideoTextEditor from './VideoTextEditor';
import { cachedNextVideoSuggestion, isInspirationalCategory, refreshNextVideoSuggestion, type NextVideoIdea } from './assistant/videoIdeas';
import { useVideoIdeas } from './useVideoIdeas';
import './library.css';
import './series.css';

type Props = {
  workspace: Workspace;
  loaded: boolean;
  busy: boolean;
  onSave: (next: Workspace, message: string) => Promise<boolean | undefined>;
  onManageSources?: () => void;
  /** Shows only this brand's content, inside its brand page (no page header or brand switcher). */
  brandId?: string;
  /** Goes to the brand's Socials tab, where posting is set up and socials are linked. */
  onShowAccounts?: () => void;
  /** Goes to Settings → Ayrshare (e.g. to connect Ayrshare or add X keys). */
  onOpenSettings?: () => void;
};
type Panel = 'make' | 'add' | null;
const ORDER = PLATFORMS.map((platform) => platform.id);
/** Social videos are vertical, so new AI videos default to portrait. */
const DEFAULT_RATIO = '9:16';
/** A copy of a per-social record without one social. */
function omit<T>(record: Partial<Record<Platform, T>> | undefined, platform: Platform): Partial<Record<Platform, T>> {
  const next = { ...record };
  delete next[platform];
  return next;
}

/** The socials a brand posts to: every linked social on Ayrshare (or saved accounts when offline), in platform order. */
export function brandSocials(workspace: Workspace, brandId: string, statuses?: SocialStatus[]): Platform[] {
  if (statuses) return linkedStatuses(statuses).map((status) => status.platform);
  return ORDER.filter((platform) => workspace.accounts.some((account) => account.brandId === brandId && account.platform === platform));
}
/** How far a category is: videos, and how many are up on every social of the brand. */
export function categoryProgress(videos: Video[], socials: Platform[]) {
  const everywhere = videos.filter((video) => socials.length > 0 && socials.every((platform) => video.posted.includes(platform))).length;
  return { total: videos.length, everywhere };
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
/** "3 videos · 2 posts to make · 1 posted everywhere": what is left in a category, counted per social. */
export function categoryLine(videos: Video[], socials: Platform[]) {
  const parts = [plural(videos.length, 'video')];
  if (socials.length && videos.length) {
    const ready = videos.filter((video) => !video.generation);
    const left = ready.reduce((sum, video) => sum + socials.filter((platform) => !video.posted.includes(platform)).length, 0);
    const everywhere = categoryProgress(videos, socials).everywhere;
    parts.push(left ? `${plural(left, 'post')} to make` : 'nothing left to post');
    if (everywhere) parts.push(`${everywhere} posted everywhere`);
  }
  return parts.join(' · ');
}

/**
 * A brand's videos, grouped into categories, moving from Making to Review to Ready to Posted.
 * Videos can be added from a file or made with an AI video source; each has its own post details.
 */
export default function VideoLibrary({ workspace, loaded, busy, onSave, onManageSources, brandId: fixedBrand, onShowAccounts, onOpenSettings }: Props) {
  const brands = workspace.brands;
  const categories = workspace.categories ?? [];
  const videos = workspace.videos ?? [];
  const [brandId, setBrandId] = useState(fixedBrand ?? brands[0]?.id ?? '');
  const brand = brands.find((item) => item.id === (fixedBrand ?? brandId)) ?? (fixedBrand ? undefined : brands[0]);
  const brandCategories = categories.filter((category) => category.brandId === brand?.id);
  const [categoryId, setCategoryId] = useState('');
  const category = brandCategories.find((item) => item.id === categoryId) ?? brandCategories[0];
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [stage, setStage] = useState<Stage | 'all'>('all');
  const [error, setError] = useState('');
  const latestWorkspace = useRef(workspace);
  latestWorkspace.current = workspace;
  const generations = useVideoGenerations(workspace, onSave);
  const statuses = useBrandStatuses(workspace, brand?.id);
  const socials = brand ? brandSocials(workspace, brand.id, statuses) : [];
  /** The one step that unblocks a social: Settings for Ayrshare/X keys, or the brand's Socials tab. */
  function fix(status: SocialStatus) {
    const kind = status.action?.kind;
    if ((kind === 'connect-ayrshare' || kind === 'x-keys') && onOpenSettings) onOpenSettings();
    else onShowAccounts?.();
  }
  const inCategory = videos.filter((video) => video.categoryId === category?.id).sort((a, b) => b.createdAt - a.createdAt);
  const shown = stage === 'all' ? inCategory : inCategory.filter((video) => videoStage(video, socials) === stage);
  const disabled = !loaded || busy;

  const save = (next: Partial<Workspace>, message: string) => onSave({ ...workspace, ...next }, message);
  useAutoFill(workspace, brand?.id, onSave);
  function pickCategory(id: string) { setCategoryId(id); setPanel(null); setError(''); }
  function addCategory(event: FormEvent) {
    event.preventDefault();
    const name = newCategory.trim();
    if (!brand || !name || disabled) return;
    if (brandCategories.some((item) => item.name.toLowerCase() === name.toLowerCase())) { setError(`${brand.name} already has a ${name} category.`); return; }
    const made: VideoCategory = { id: crypto.randomUUID(), brandId: brand.id, name };
    setError('');
    void save({ categories: [...categories, made] }, `Added the ${name} category.`).then((ok) => { if (ok) { setNewCategory(''); setAddingCategory(false); pickCategory(made.id); } });
  }
  /** Marks a video posted (made outside the app) or not posted on one social. Ayrshare's own posts come back by themselves. */
  function togglePosted(video: Video, platform: Platform) {
    if (disabled) return;
    const posted = video.posted.includes(platform);
    const changed: Video = posted
      ? { ...video, posted: video.posted.filter((item) => item !== platform), postedAt: omit(video.postedAt, platform), links: omit(video.links, platform), scheduled: omit(video.scheduled, platform) }
      : { ...video, posted: [...video.posted, platform], postedAt: { ...video.postedAt, [platform]: Date.now() } };
    void save({ videos: videos.map((item) => item.id === video.id ? changed : item) }, posted ? `Marked "${video.title}" as not posted on ${getPlatform(platform).name}.` : `Marked "${video.title}" as posted on ${getPlatform(platform).name}.`);
  }
  /** Saves a video's post details (and its category's defaults when asked), keeping where it is posted or scheduled as it is now. */
  function savePost(draft: Video, saveDefaults: boolean, message: string) {
    const current = latestWorkspace.current;
    const nextCategories = saveDefaults ? (current.categories ?? []).map((item) => item.id === draft.categoryId ? { ...item, defaults: { caption: draft.caption, hashtags: draft.details?.hashtags ?? [] } } : item) : current.categories;
    return onSave({ ...current, videos: (current.videos ?? []).map((item) => item.id === draft.id ? { ...item, title: draft.title, caption: draft.caption, details: draft.details } : item), categories: nextCategories }, message);
  }
  /**
   * Records a video saved by the text editor: a new video in the same category with the post text carried over,
   * or, when changing the text of a text video that isn't posted anywhere yet, that same video with the new file.
   */
  function saveTextVideo(video: Video, path: string, edit: TextEdit) {
    const current = latestWorkspace.current;
    const list = current.videos ?? [];
    const existing = list.find((item) => item.id === video.id);
    if (existing?.textEdit && existing.posted.length === 0) {
      return onSave({ ...current, videos: list.map((item) => item.id === video.id ? { ...item, mediaSource: path, textEdit: edit } : item) }, `Saved the new text on "${video.title}".`);
    }
    const made: Video = { id: crypto.randomUUID(), brandId: video.brandId, categoryId: video.categoryId, title: `${video.title} with text`, mediaSource: path, caption: video.caption, posted: [], createdAt: Date.now(),
      ...(video.details ? { details: video.details } : {}), ...(video.prompt ? { prompt: video.prompt } : {}), textEdit: edit };
    return onSave({ ...current, videos: [...list, made] }, `Saved "${made.title}" in ${current.categories?.find((item) => item.id === video.categoryId)?.name ?? 'the category'}.`);
  }
  function removeVideo(video: Video) {
    const note = video.generation?.status === 'working' ? ' The source may still finish it, but it will not be saved here.' : ' This does not delete it from any social or from your PC.';
    if (disabled || !window.confirm(`Remove "${video.title}" from ${category?.name}?${note}`)) return;
    void save({ videos: videos.filter((item) => item.id !== video.id) }, `Removed "${video.title}".`);
  }

  const header = fixedBrand ? null : <PageHeader title="Video library" description="Each brand's videos, grouped into categories. Add a file or make one with AI, then post it to the brand's socials."/>;
  if (!brand) return <>{header}<section className="card empty-state"><div className="empty-icon"><Film size={22}/></div><strong>No brands yet</strong><p>Create a brand first. Its categories and videos show up here.</p></section></>;
  const brandNotes = [brand.notes, ...workspace.accounts.filter((account) => account.brandId === brand.id).map((account) => account.bio ?? '')].filter(Boolean).join('\n').slice(0, 3000);
  const counts = Object.fromEntries(STAGES.map(({ id }) => [id, inCategory.filter((video) => videoStage(video, socials) === id).length])) as Record<Stage, number>;

  return <>
    {header}
    {!fixedBrand && brands.length > 1 && <div className="segmented library-brands" role="group" aria-label="Brand">{brands.map((item) => <button type="button" key={item.id} aria-pressed={item.id === brand.id} onClick={() => { setBrandId(item.id); pickCategory(''); }}>{item.name}</button>)}</div>}
    <div className="library-layout">
      <nav className="library-categories" aria-label="Categories">
        <div className="library-categories-head"><span>Categories</span>
          <button type="button" className="icon-button" aria-label="New category" aria-expanded={addingCategory} onClick={() => setAddingCategory((open) => !open)}>{addingCategory ? <X size={15}/> : <Plus size={15}/>}</button>
        </div>
        {addingCategory && <form className="inline-add" onSubmit={addCategory}>
          <label htmlFor="new-category" className="sr-only">Category name</label>
          <input id="new-category" autoFocus maxLength={80} placeholder="Category name" value={newCategory} onChange={(event) => setNewCategory(event.target.value)}/>
          <button className="outline-button small-button" disabled={disabled || !newCategory.trim()}>Add</button>
        </form>}
        {brandCategories.length === 0 && !addingCategory && <p className="library-hint">No categories yet.</p>}
        <ul>{brandCategories.map((item) => {
          const count = videos.filter((video) => video.categoryId === item.id).length;
          return <li key={item.id}><button type="button" className={item.id === category?.id ? 'selected' : ''} aria-pressed={item.id === category?.id} onClick={() => pickCategory(item.id)}><span>{item.name}</span><small>{count}</small></button></li>;
        })}</ul>
      </nav>
      <section className="library-main">
        {!category ? <div className="card empty-state"><div className="empty-icon"><Film size={22}/></div><strong>Add a category to start</strong><p>Videos live in a category of {brand.name}, like Rabbit. Each video goes to every social of the brand.</p><button className="primary-button" onClick={() => setAddingCategory(true)}><Plus size={15}/> New category</button></div> : <>
          <div className="library-head">
            <div><h2>{category.name}</h2><p>{categoryLine(inCategory, socials)}</p></div>
            <div className="library-actions">
              <button type="button" className={panel === 'make' ? 'outline-button' : 'primary-button'} aria-expanded={panel === 'make'} onClick={() => setPanel(panel === 'make' ? null : 'make')}><Sparkles size={15}/> Make a video</button>
              <button type="button" className="outline-button" aria-expanded={panel === 'add'} onClick={() => setPanel(panel === 'add' ? null : 'add')}><Plus size={15}/> Add a file</button>
            </div>
          </div>
          {panel === 'make' && <MakeVideo key={category.id} brandName={brand.name} brandNotes={brandNotes} category={category} existingVideos={inCategory} brandInspirationals={workspace.inspirationals?.find((item) => item.brandId === brand.id)} disabled={disabled} onMake={generations.make} onClose={() => setPanel(null)} onManageSources={onManageSources}/>}
          {panel === 'add' && <AddVideo key={category.id} brandId={brand.id} category={category} disabled={disabled} onSave={(video) => save({ videos: [...videos, video] }, `Added "${video.title}" to ${category.name}.`)} onClose={() => setPanel(null)}/>}
          {socials.length === 0 && <p className="library-hint">No socials linked on Ayrshare for {brand.name} yet. {onShowAccounts ? <button type="button" className="text-button" onClick={onShowAccounts}>Link socials</button> : 'Link them on the Socials tab.'}</p>}
          {inCategory.length > 0 && <div className="segmented library-stages" role="group" aria-label="Stage">
            <button type="button" aria-pressed={stage === 'all'} onClick={() => setStage('all')}>All <small>{inCategory.length}</small></button>
            {STAGES.map(({ id, label }) => <button type="button" key={id} aria-pressed={stage === id} onClick={() => setStage(id)}>{label} <small>{counts[id]}</small></button>)}
          </div>}
          {inCategory.length === 0 ? <div className="library-empty">No videos in {category.name} yet. Make one with AI or add a file.</div>
            : shown.length === 0 ? <div className="library-empty">Nothing in {STAGES.find((item) => item.id === stage)?.label} right now.</div> : <ul className="library-videos">
            {shown.map((video) => {
              const rowSocials = ORDER.filter((platform) => socials.includes(platform) || video.posted.includes(platform) || Boolean(video.scheduled?.[platform]));
              return <VideoRow key={video.id} video={video} socials={rowSocials} busy={busy} disabled={disabled} progress={generations.progress[video.id]}
              onToggle={(platform) => togglePosted(video, platform)} onRemove={() => removeVideo(video)} onRetry={() => generations.retry(video)}
              category={category} brandName={brand.name} brandNotes={brandNotes} onSaveText={(path, edit) => saveTextVideo(video, path, edit)} onSavePost={(draft, defaults) => savePost(draft, defaults, `Saved the post details of "${draft.title}".`)}
              statuses={statuses} onFix={fix} autoSchedule={postingSettings(workspace).autoSchedule}
              part={videoPartLabel(workspace, video)} waitingOn={(platform) => waitingOnEarlierPart(workspace, video, platform)} earlierPart={(platform) => earlierPartMissing(workspace, video, platform)}/>;
            })}
          </ul>}
        </>}
        {error && <div className="error-message" role="alert">{error}</div>}
      </section>
    </div>
  </>;
}

/**
 * Every video is a post from the start: once a video of the brand has its file and no description yet,
 * the local assistant writes one with hashtags (one video at a time, once per video while the app is open).
 * If the assistant is not running, the post keeps its category's defaults.
 */
function useAutoFill(workspace: Workspace, brandId: string | undefined, onSave: Props['onSave']) {
  const latest = useRef(workspace);
  latest.current = workspace;
  const tried = useRef(new Set<string>());
  const running = useRef(false);
  const [tick, setTick] = useState(0);
  const next = (workspace.videos ?? []).find((video) => video.brandId === brandId && !video.generation && video.mediaSource && !video.caption.trim() && !tried.current.has(video.id));
  useEffect(() => {
    if (!next || running.current || !isTauri()) return;
    const video = next;
    tried.current.add(video.id);
    running.current = true;
    const current = latest.current;
    const brand = current.brands.find((item) => item.id === video.brandId)?.name ?? '';
    const category = current.categories?.find((item) => item.id === video.categoryId);
    const socials = brandSocials(current, video.brandId);
    const limit = Math.min(...(socials.length ? socials : ['instagram' as Platform]).map((platform) => LIMITS[platform].text));
    suggestPost({ brand, category: category?.name ?? '', title: video.title, prompt: video.prompt, socials: socials.map((platform) => getPlatform(platform).name), currentHashtags: detailsOf(video).hashtags, limit })
      .then((idea) => {
        const now = latest.current;
        const saved = (now.videos ?? []).find((item) => item.id === video.id);
        if (!saved || saved.caption.trim()) return;
        const details = detailsOf(saved);
        const filled = { ...saved, caption: idea.description, details: { ...details, hashtags: idea.hashtags.length ? idea.hashtags : details.hashtags } };
        return onSave({ ...now, videos: (now.videos ?? []).map((item) => item.id === video.id ? filled : item) }, `Wrote the post for "${video.title}". Check it and approve it to post.`);
      })
      .catch(() => { /* Assistant not running: the post keeps its category's defaults. */ })
      .finally(() => { running.current = false; setTick((value) => value + 1); });
  }, [next?.id, tick]);
}

type RowProps = { video: Video; category: VideoCategory; brandName: string; brandNotes?: string; onSaveText?: (path: string, edit: TextEdit) => Promise<boolean | undefined>; socials: Platform[]; busy: boolean; disabled: boolean; progress?: string; onToggle: (platform: Platform) => void; onRemove: () => void; onRetry: () => void;
  onSavePost?: (draft: Video, saveDefaults: boolean) => Promise<boolean | undefined>;
  statuses: SocialStatus[]; onFix: (status: SocialStatus) => void;
  /** Whether the queue schedules waiting videos by itself. */
  autoSchedule: boolean;
  /** For a series episode: "Part 2 of 5", and why it can't go up on a social before an earlier part. */
  part?: string | null; waitingOn?: (platform: Platform) => string | null; earlierPart?: (platform: Platform) => number | null };
/**
 * One video as a post: its picture and text on the left, and a tile for every social of the brand that
 * says where it stands there (posted, scheduled, failed, waiting in the queue, or what's missing) with the
 * one button that moves it on. Everything goes out through Ayrshare.
 */
function VideoRow({ video, category, brandName, brandNotes = '', onSaveText, socials, busy, disabled, progress, onToggle, onRemove, onRetry, onSavePost, statuses, onFix, autoSchedule, part, waitingOn, earlierPart }: RowProps) {
  const ayrshare = useAyrshare();
  const job = video.generation;
  const fileName = video.mediaSource.split(/[\\/]/).pop();
  const playable = !job && isLocalVideo(video.mediaSource);
  const [watching, setWatching] = useState(false);
  const [editing, setEditing] = useState(false);
  const [addingText, setAddingText] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const tags = detailsOf(video).hashtags;
  const { confirm, dialog } = useConfirm();
  const scheduledCount = socials.filter((platform) => video.scheduled?.[platform]?.state === 'scheduled').length;
  const done = videoProgress(video, socials);
  const statusOf = (platform: Platform) => statuses.find((status) => status.platform === platform)!;
  const sending = socials.some((platform) => ayrshare.isSending(video.id, platform));

  async function run(action: () => Promise<void>) {
    setError(''); setNote('');
    try { await action(); } catch (reason) { setError(errorText(reason)); }
  }
  /** Posts to one social right away through Ayrshare, after one confirmation. */
  async function postNow(platform: Platform) {
    const name = getPlatform(platform).name;
    const problems = detailProblems(video, socials);
    if (problems.length) { setEditing(true); setError(problems[0]); return; }
    const order = waitingOn?.(platform);
    if (order) { setError(order); return; }
    const as = statusOf(platform).linkedAs;
    const caption = postText(video, platform);
    const ok = await confirm({ title: `Post "${video.title}" to ${name} now?`,
      body: <><p>It goes live on {as ? <strong>{platform === 'youtube' || platform === 'facebook' ? as : `@${as.replace(/^@/, '')}`}</strong> : `${brandName}'s ${name}`} right away, through Ayrshare.</p>{caption ? <p className="confirm-caption">{caption}</p> : <p className="post-empty">No caption.</p>}</>,
      confirmLabel: `Post to ${name}` });
    if (!ok) return;
    await run(async () => {
      const result = await ayrshare.send(video.id, platform);
      if (result.post.state === 'failed') throw new Error(`${name}: ${result.post.error ?? 'Ayrshare did not post it.'}`);
      setNote(result.post.state === 'posted' ? `Posted on ${name}.` : `${name} is processing it. It shows as posted once Ayrshare confirms.`);
    });
  }
  async function cancel(platform: Platform) {
    const name = getPlatform(platform).name;
    if (!await confirm({ title: `Cancel the ${name} post?`, body: <p>"{video.title}" comes off Ayrshare's schedule and goes back to waiting in the queue.</p>, confirmLabel: 'Cancel the post' })) return;
    await run(() => ayrshare.cancel(video.id, platform));
  }
  async function unmark(platform: Platform) {
    const name = getPlatform(platform).name;
    if (await confirm({ title: `Mark as not posted on ${name}?`, body: <p>"{video.title}" goes back to waiting for {name}. Nothing is removed from {name}.</p>, confirmLabel: 'Mark as not posted' })) onToggle(platform);
  }
  const openLink = (url: string) => void run(() => openPostLink(url));

  function destination(platform: Platform) {
    const name = getPlatform(platform).name;
    const status = statusOf(platform);
    const post = video.scheduled?.[platform];
    const link = video.links?.[platform];
    let tone: Tone = status.tone;
    let line: React.ReactNode = status.label;
    let action: React.ReactNode = null;
    let title = status.detail;
    if (video.posted.includes(platform)) {
      tone = 'ok'; line = 'Posted'; title = `Posted on ${name}`;
      action = <>{link && <button type="button" className="dest-link" aria-label={`View on ${name}`} onClick={() => openLink(link)}><ExternalLink size={12}/> View</button>}
        {!post && <button type="button" className="dest-link quiet" disabled={disabled} aria-label={`Mark as not posted on ${name}`} title={`Mark as not posted on ${name}`} onClick={() => void unmark(platform)}>Undo</button>}</>;
    } else if (ayrshare.isSending(video.id, platform)) {
      tone = 'checking'; line = <><Loader2 size={12} className="spin"/> Sending…</>;
    } else if (post?.state === 'scheduled') {
      tone = 'ready'; line = <><CalendarClock size={12}/> {whenLabel(post.at)}</>; title = `Scheduled through Ayrshare for ${new Date(post.at).toLocaleString()}`;
      action = <button type="button" className="dest-link quiet" disabled={disabled} aria-label={`Cancel the ${name} post`} onClick={() => void cancel(platform)}>Cancel</button>;
    } else if (post?.state === 'failed') {
      tone = 'problem'; line = 'Failed'; title = post.error ?? 'Ayrshare could not post it.';
      action = <button type="button" className="dest-button" aria-label={`Retry ${name}`} title={title} disabled={disabled} onClick={() => void run(() => ayrshare.retry(video.id, platform))}><RotateCcw size={12}/> Retry</button>;
    } else if (job) {
      tone = 'muted'; line = job.status === 'failed' ? 'No video to post' : 'Waits for the video';
    } else if (earlierPart?.(platform)) {
      tone = 'muted'; line = `After Part ${earlierPart(platform)}`;
    } else if (status.canPost) {
      tone = 'ready'; line = autoSchedule ? 'In the queue' : 'Ready';
      title = autoSchedule ? `Waits its turn in the queue and gets scheduled through Ayrshare. Post now skips the queue.` : status.detail;
      action = <button type="button" className="dest-button primary" aria-label={`Post to ${name} now`} disabled={disabled || busy || !isLocalVideo(video.mediaSource)} onClick={() => void postNow(platform)}><Send size={12}/> Post now</button>;
    } else if (status.action) {
      action = <button type="button" className="dest-button" aria-label={`${status.action.label} (${name})`} disabled={busy} title={status.detail} onClick={() => onFix(status)}>{status.action.short}</button>;
    }
    return <div key={platform} className={`dest tone-${tone}`} title={title}>
      <BrandMark platform={platform} small/>
      <div className="dest-text"><strong>{name}</strong><small>{line}</small></div>
      {action && <div className="dest-actions">{action}</div>}
    </div>;
  }

  return <li className={`library-video vcard ${job ? `is-${job.status}` : ''}`} aria-label={video.title}>
    <div className="vcard-main">
      <VideoThumb video={video} playable={playable} watching={watching} onToggle={() => setWatching(!watching)}/>
      <div className="vcard-body">
        <div className="vcard-top">
          <div className="library-video-titleline">{part && <span className="series-badge">{part}</span>}{playable ? <button type="button" className="library-video-title" onClick={() => setWatching(!watching)}>{video.title}</button> : <strong className="library-video-title">{video.title}</strong>}</div>
          <span className={`progress-pill state-${done.state}`}>{progressLabel(done, scheduledCount)}</span>
          <div className="vcard-tools">
            {playable && onSaveText && <button type="button" className="ghost-button small-button" disabled={disabled} title="Put animated text on this video" onClick={() => setAddingText(true)}><Type size={14}/> {video.textEdit ? 'Edit text' : 'Add text'}</button>}
            {!job && onSavePost && <button type="button" className="ghost-button small-button" aria-expanded={editing} onClick={() => setEditing(!editing)}><Pencil size={14}/> Edit post</button>}
            {job && <button type="button" className="ghost-button small-button" disabled={disabled} onClick={onRetry}><RotateCw size={14}/> {job.status === 'failed' ? 'Try again' : 'Check now'}</button>}
            <button type="button" className="icon-button" aria-label={`Remove ${video.title}`} title="Remove from Social Space" disabled={disabled || sending} onClick={onRemove}><Trash2 size={15}/></button>
          </div>
        </div>
        {job?.status === 'working' && <p className="vcard-meta">Being made by {job.sourceName} ({PROVIDERS[job.provider]?.name ?? job.provider}){progress ? ` · ${progress}` : ''}. Saves here when ready.</p>}
        {job?.status === 'failed' && <p className="vcard-meta library-failed">{job.message || `${job.sourceName} could not make this video.`}</p>}
        {!job && !editing && <div className="vcard-caption" aria-label="Post">
          {video.caption.trim() ? <p>{video.caption.trim()}</p> : <p className="post-empty">No description yet. Edit the post or use Suggest with AI.</p>}
          {tags.length > 0 && <p className="post-tags">{hashtagText(tags)}</p>}
        </div>}
        {!job && <p className="vcard-meta" title={video.mediaSource}>{fileName || 'No file yet'}</p>}
      </div>
    </div>
    {socials.length > 0 && !editing && <div className="dest-grid" role="group" aria-label="Where it goes">{socials.map(destination)}</div>}
    {!editing && done.state !== 'making' && <PartnerReviewControls video={video} socials={socials} disabled={disabled}/>}
    {note && <p className="library-hint" role="status">{note}</p>}
    {dialog}
    {error && !editing && <div className="error-message" role="alert">{error}</div>}
    {editing && onSavePost && <PostPanel video={video} category={category} brandName={brandName} socials={socials} disabled={disabled} error={error}
      onSave={onSavePost} onClose={() => { setEditing(false); setError(''); }} statuses={statuses} onFix={onFix}/>}
    {playable && watching && <VideoPlayer path={video.mediaSource} title={video.title}/>}
    {addingText && onSaveText && <VideoTextEditor video={video} brandName={brandName} brandNotes={brandNotes} categoryName={category.name} onSaved={onSaveText} onClose={() => setAddingText(false)}/>}
  </li>;
}

/** The video's first frame (or its cover) as a thumbnail; plays it in the row when clicked. */
function VideoThumb({ video, playable, watching, onToggle }: { video: Video; playable: boolean; watching: boolean; onToggle: () => void }) {
  const [src, setSrc] = useState('');
  const job = video.generation;
  const cover = detailsOf(video).coverMs;
  useEffect(() => {
    if (!playable || !isTauri()) return;
    let live = true;
    videoPreviewUrl(video.mediaSource).then((url) => { if (live) setSrc(url); }).catch(() => undefined);
    return () => { live = false; };
  }, [video.mediaSource, playable]);
  const inner = src ? <video src={`${src}#t=${(cover ?? 500) / 1000}`} muted preload="metadata" aria-hidden="true"/>
    : <span className="vthumb-icon">{job?.status === 'working' ? <Loader2 size={18} className="spin"/> : job?.status === 'failed' ? <AlertCircle size={18}/> : <Film size={18}/>}</span>;
  if (!playable) return <div className={`vthumb ${job ? `is-${job.status}` : ''}`}>{inner}</div>;
  return <button type="button" className="vthumb" aria-label={`${watching ? 'Hide' : 'Play'} ${video.title}`} aria-expanded={watching} onClick={onToggle}>
    {inner}<span className="vthumb-play">{watching ? <X size={16}/> : <Play size={16}/>}</span>
  </button>;
}

type PanelProps = { video: Video; category: VideoCategory; brandName: string; socials: Platform[]; disabled: boolean;
  error: string; onSave: (draft: Video, saveDefaults: boolean) => Promise<boolean | undefined>; onClose: () => void; statuses: SocialStatus[]; onFix: (status: SocialStatus) => void };
/**
 * Everything that goes out with the video (description, hashtags, cover, YouTube title, AI label), starting
 * from the category's saved defaults, and where it stands on each social.
 */
function PostPanel({ video, category, brandName, socials, disabled, error: postError, onSave, onClose, statuses, onFix }: PanelProps) {
  const start = startingPost(video, category);
  const [caption, setCaption] = useState(start.caption);
  const [tags, setTags] = useState(hashtagText(start.details.hashtags));
  const [details, setDetails] = useState<PostDetails>(start.details);
  const [saveDefaults, setSaveDefaults] = useState(!category.defaults);
  const [suggesting, setSuggesting] = useState(false);
  const [ghost, setGhost] = useState<PostSuggestion | null>(null);
  const [error, setError] = useState('');
  const set = (change: Partial<PostDetails>) => setDetails((current) => ({ ...current, ...change }));
  const draft: Video = { ...video, caption: caption.trim(), details: { ...details, hashtags: parseHashtags(tags) } };
  const problems = detailProblems(draft, socials);
  const text = postText(draft);
  const id = (name: string) => `${name}-${video.id}`;
  const limit = Math.min(...(socials.length ? socials : ['instagram' as Platform]).map((platform) => LIMITS[platform].text));

  // An empty description or hashtags box shows Grok's suggestion in grey (Tab takes it), fetched once per video.
  const needsGhost = !caption.trim() || !tags.trim();
  useEffect(() => {
    if (!needsGhost) return;
    let live = true;
    cachedPostSuggestion(video.id, { brand: brandName, category: category.name, title: video.title, prompt: video.prompt, socials: socials.map((platform) => getPlatform(platform).name), currentHashtags: parseHashtags(tags), limit })
      .then((idea) => { if (live) setGhost(idea); }).catch(() => undefined);
    return () => { live = false; };
  }, [video.id]);
  async function suggest() {
    if (suggesting) return;
    setSuggesting(true); setError('');
    try {
      const idea = await suggestPost({ brand: brandName, category: category.name, title: video.title, prompt: video.prompt, socials: socials.map((platform) => getPlatform(platform).name), currentHashtags: parseHashtags(tags), limit });
      if (idea.description) setCaption(idea.description);
      if (idea.hashtags.length) setTags(hashtagText(idea.hashtags));
    } catch (reason) { setError(errorText(reason, 'The assistant could not suggest anything. Check the assistant under Settings.')); }
    finally { setSuggesting(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (disabled || problems.length) return;
    if (await onSave(draft, saveDefaults)) onClose();
  }

  return <form className="card library-panel post-panel" aria-label={`Post ${video.title}`} onSubmit={(event) => void save(event)}>
    <div className="post-panel-head"><label htmlFor={id('caption')}>Description</label>
      <button type="button" className="ghost-button small-button" disabled={suggesting} onClick={() => void suggest()}>{suggesting ? <><Loader2 size={14} className="spin"/> Writing…</> : <><Sparkles size={14}/> Suggest with AI</>}</button></div>
    <GhostTextarea id={id('caption')} rows={3} maxLength={5000} value={caption} suggestion={ghost?.description} onAccept={setCaption} onChange={(event) => setCaption(event.target.value)} placeholder="What the video is about. It goes out as the caption, and as the description on YouTube."/>
    <label htmlFor={id('tags')}>Hashtags</label>
    <GhostInput id={id('tags')} value={tags} suggestion={ghost?.hashtags.length ? hashtagText(ghost.hashtags) : undefined} onAccept={setTags} onChange={(event) => setTags(event.target.value)} onBlur={() => setTags(hashtagText(parseHashtags(tags)))} placeholder="#bunny #cute #snow"/>
    <p className="library-hint">{parseHashtags(tags).length} hashtags · {text.length} characters{socials.length ? ` (limits: ${socials.map((platform) => `${getPlatform(platform).name} ${LIMITS[platform].text.toLocaleString()}`).join(', ')})` : ''}. Hashtags go after the description.</p>
    <label className="check-row"><input type="checkbox" checked={saveDefaults} onChange={(event) => setSaveDefaults(event.target.checked)}/> Start new {category.name} videos with this description and these hashtags</label>
    {socials.includes('youtube') && <><label htmlFor={id('yt-title')}>YouTube title</label><input id={id('yt-title')} maxLength={YOUTUBE_TITLE_LIMIT} value={details.youtubeTitle} onChange={(event) => set({ youtubeTitle: event.target.value })}/></>}
    {isLocalVideo(video.mediaSource) && <CoverPicker path={video.mediaSource} value={details.coverMs} onChange={(coverMs) => set({ coverMs })}/>}
    <div className="details-checks">
      <label className="check-row" title={madeInApp(video) ? 'Made in Social Space with AI, so it is always labeled.' : undefined}><input type="checkbox" checked={details.madeWithAi || madeInApp(video)} disabled={madeInApp(video)} onChange={(event) => set({ madeWithAi: event.target.checked })}/> Made with AI: labeled as AI on every social (AI label on YouTube, TikTok, Instagram and X; #{AI_TAG} in the text on X and Facebook)</label>
      {socials.includes('instagram') && <label className="check-row"><input type="checkbox" checked={details.shareToFeed} onChange={(event) => set({ shareToFeed: event.target.checked })}/> Also show the Instagram Reel in the main feed</label>}
      {socials.includes('youtube') && <label className="check-row"><input type="checkbox" checked={details.madeForKids} onChange={(event) => set({ madeForKids: event.target.checked })}/> Made for kids (YouTube asks this of every video)</label>}
    </div>

    {socials.length > 0 && <div className="post-targets" aria-label="Where it goes">
      <span className="cover-label">Where it goes</span>
      {socials.map((platform) => {
        const status = statuses.find((item) => item.platform === platform);
        const post = video.scheduled?.[platform];
        const state = video.posted.includes(platform) ? <span className="pill active"><span className="dot"/>Posted</span>
          : post?.state === 'scheduled' ? <span className="post-target-note">Scheduled through Ayrshare for {whenLabel(post.at)}. Saved changes go out with it only if you cancel and schedule it again.</span>
          : post?.state === 'failed' ? <span className="post-target-note danger-text">Failed: {post.error ?? 'Ayrshare could not post it.'}</span>
          : status?.canPost ? <span className="post-target-note">{status.detail}</span>
          : <><span className="post-target-note">{status?.detail ?? 'Not set up yet.'}</span>{status?.action && <button type="button" className="outline-button small-button" onClick={() => onFix(status)}>{status.action.label}</button>}</>;
        return <div className="post-target" key={platform}><BrandMark platform={platform} small/><strong>{getPlatform(platform).name}</strong>{state}</div>;
      })}
    </div>}

    {problems.map((problem) => <div key={problem} className="error-message" role="alert">{problem}</div>)}
    {(error || postError) && <div className="error-message" role="alert">{error || postError}</div>}
    <div className="library-panel-buttons">
      <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
      <button className="primary-button" disabled={disabled || problems.length > 0}>Save</button>
    </div>
  </form>;
}

/** Picks the cover as a moment of the video. Instagram and TikTok use that frame; YouTube picks its own unless the channel is verified. */
function CoverPicker({ path, value, onChange }: { path: string; value?: number; onChange: (ms: number | undefined) => void }) {
  const [src, setSrc] = useState('');
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let live = true;
    videoPreviewUrl(path).then((url) => { if (live) setSrc(url); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [path]);
  const ms = value ?? 0;
  function seek(next: number) {
    onChange(next);
    if (ref.current) ref.current.currentTime = next / 1000;
  }
  return <div className="cover-picker">
    <span className="cover-label">Cover</span>
    {failed ? <p className="library-hint">This video can't be previewed here, so the cover is its first frame.</p> : <div className="cover-row">
      {src ? <video ref={ref} src={src} muted preload="metadata" aria-label="Cover frame" onLoadedMetadata={(event) => { const video = event.currentTarget; setDuration(Math.floor(video.duration * 1000) || 0); video.currentTime = ms / 1000; }}/> : <div className="cover-loading"><Loader2 size={16} className="spin"/></div>}
      <div className="cover-controls">
        <input type="range" aria-label="Cover moment" min={0} max={Math.max(duration, 0)} step={100} value={Math.min(ms, duration || ms)} disabled={!duration} onChange={(event) => seek(Number(event.target.value))}/>
        <small>{value == null ? 'First frame' : `Frame at ${formatMs(ms)}`}{value != null && <button type="button" className="text-button" onClick={() => { seek(0); onChange(undefined); }}>Use first frame</button>}</small>
      </div>
    </div>}
  </div>;
}

/** Plays a video saved on this PC right in the library. */
function VideoPlayer({ path, title }: { path: string; title: string }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    videoPreviewUrl(path).then((url) => { if (live) setSrc(url); }).catch((reason) => { if (live) setError(errorText(reason, 'Could not open this video.')); });
    return () => { live = false; };
  }, [path]);
  const act = (action: (file: string) => Promise<void>) => () => { setError(''); action(path).catch((reason) => setError(errorText(reason))); };
  return <div className="library-player">
    {src ? <video src={src} controls autoPlay aria-label={title} onError={() => setError('This video could not be played here. Try opening it in your player.')}/> : !error && <div className="library-player-loading"><Loader2 size={18} className="spin"/></div>}
    <div className="library-player-buttons">
      <button type="button" className="ghost-button small-button" onClick={act(openVideoFile)}><ExternalLink size={14}/> Open in player</button>
      <button type="button" className="ghost-button small-button" onClick={act(showVideoInFolder)}><FolderOpen size={14}/> Show in folder</button>
    </div>
    {error && <div className="error-message" role="alert">{error}</div>}
  </div>;
}

type AddProps = { brandId: string; category: VideoCategory; disabled: boolean; onSave: (video: Video) => Promise<boolean | undefined>; onClose: () => void };
function AddVideo({ brandId, category, disabled, onSave, onClose }: AddProps) {
  const [title, setTitle] = useState('');
  const [mediaSource, setMediaSource] = useState('');
  const [caption, setCaption] = useState('');
  const [showCaption, setShowCaption] = useState(false);
  const [error, setError] = useState('');
  async function pickFile() {
    try { const path = await chooseVideoFile(); if (path) { setMediaSource(path); if (!title.trim()) setTitle(path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? ''); } }
    catch (reason) { setError(errorText(reason)); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || disabled) return;
    const start = newPost(category, true);
    const video: Video = { id: crypto.randomUUID(), brandId, categoryId: category.id, title: title.trim(), mediaSource: mediaSource.trim(), posted: [], createdAt: Date.now(), ...start, caption: caption.trim() || start.caption };
    void onSave(video).then((ok) => { if (ok) onClose(); });
  }
  return <form className="card library-panel" onSubmit={submit} aria-label={`Add a video to ${category.name}`}>
    <div className="field-row">
      <div><label htmlFor="video-file">Video file</label><div className="media-picker"><input id="video-file" value={mediaSource} maxLength={1000} onChange={(event) => setMediaSource(event.target.value)} placeholder="Choose a file"/><button type="button" className="outline-button" disabled={disabled} onClick={() => void pickFile()}><FolderOpen size={15}/> Browse</button></div></div>
      <div><label htmlFor="video-title">Title</label><input id="video-title" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} required/></div>
    </div>
    {showCaption ? <><label htmlFor="video-caption">Description</label><textarea id="video-caption" rows={2} maxLength={5000} value={caption} onChange={(event) => setCaption(event.target.value)}/></>
      : <button type="button" className="library-more" onClick={() => setShowCaption(true)}><ChevronDown size={14}/> Add a description</button>}
    {error && <div className="error-message" role="alert">{error}</div>}
    <div className="library-panel-buttons"><button type="button" className="ghost-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={disabled || !title.trim()}>Add video</button></div>
  </form>;
}

const LENGTH_KEY = 'socialspace-video-length';
/** The clip length picked last, so it stays chosen when the panel opens again (otherwise the longest one is used). */
function savedLength(): number | null {
  try { const value = Number(localStorage.getItem(LENGTH_KEY)); return Number.isInteger(value) && value > 0 ? value : null; } catch { return null; }
}
function saveLength(value: number) { try { localStorage.setItem(LENGTH_KEY, String(value)); } catch { /* kept for this panel only */ } }

type MakeProps = { brandName: string; brandNotes: string; category: VideoCategory; existingVideos: Video[]; brandInspirationals?: BrandInspirationals; disabled: boolean; onMake: ReturnType<typeof useVideoGenerations>['make']; onClose: () => void; onManageSources?: () => void };
function MakeVideo({ brandName, brandNotes, category, existingVideos, brandInspirationals, disabled, onMake, onClose, onManageSources }: MakeProps) {
  const [state, setState] = useState<SourcesState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [title, setTitle] = useState('');
  const [aspectRatio, setAspectRatio] = useState(DEFAULT_RATIO);
  const [duration, setDuration] = useState<number | null>(savedLength);
  const [showOptions, setShowOptions] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingGuard = useRef(false);
  const [error, setError] = useState('');
  const [multiScene, setMultiScene] = useState(false);
  const [ideaNotice, setIdeaNotice] = useState('');
  const [nextIdea, setNextIdea] = useState<NextVideoIdea | null>(null);
  const [nextLoading, setNextLoading] = useState(false);
  const seenTitles = useRef<string[]>([]);
  useEffect(() => { listVideoSources().then(setState).catch((reason) => setLoadError(isTauri() ? errorText(reason, 'Could not load video sources.') : DESKTOP_ONLY)); }, []);

  const usable = state?.sources.filter((source) => source.status !== 'rejected') ?? [];
  const source = usable.find((item) => item.id === sourceId) ?? usable.find((item) => item.id === state?.active) ?? usable[0];
  const provider = source ? PROVIDERS[source.provider] : null;
  const inspirational = isInspirationalCategory(category.name, category.id, brandInspirationals?.categoryId);
  const existingSummary = existingVideos.slice(0, 12).map((video) => ({ title: video.title, prompt: video.prompt }));
  const sampleQuotes = inspirational
    ? [...(brandInspirationals?.phrases ?? []).filter((item) => !item.videoId), ...(brandInspirationals?.phrases ?? []).filter((item) => Boolean(item.videoId))]
      .slice(0, 5)
      .map((item) => [item.hook, item.text].filter(Boolean).join(' — '))
    : [];
  const ideaRequest = {
    brand: brandName,
    notes: brandNotes,
    category: category.name,
    durations: provider?.durations ?? [],
    existingVideos: existingSummary,
    inspirational,
    inspirationalDirection: brandInspirationals?.direction,
    sampleQuotes,
  };
  const suggestionKey = `${brandName}:${category.id}:${provider?.id ?? ''}:${existingVideos.length}`;
  const ideas = useVideoIdeas(ideaRequest);
  useEffect(() => { ideas.reset(); setMultiScene(false); setIdeaNotice(''); }, [source?.id]); // Reset choices when the supported clip lengths change.

  // Automatically suggest the next category-tailored video as soon as the panel opens.
  useEffect(() => {
    if (!provider?.durations.length) return;
    let live = true;
    setNextLoading(true);
    cachedNextVideoSuggestion(suggestionKey, ideaRequest)
      .then((idea) => {
        if (!live) return;
        setNextIdea(idea);
        if (!seenTitles.current.includes(idea.title)) seenTitles.current.push(idea.title);
      })
      .catch(() => { /* Grok offline or unconfigured: leave the prompt open for typing. */ })
      .finally(() => { if (live) setNextLoading(false); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestionKey]);

  function acceptNextIdea(idea: NextVideoIdea) {
    setPrompt(idea.prompt);
    setTitle(idea.title);
    if (provider?.durations.includes(idea.seconds)) setDuration(idea.seconds);
    setMultiScene(false);
    setIdeaNotice('');
  }

  async function rerollNextIdea() {
    if (nextLoading || !provider?.durations.length) return;
    setNextLoading(true);
    try {
      const idea = await refreshNextVideoSuggestion(suggestionKey, { ...ideaRequest, exclude: [...seenTitles.current] });
      setNextIdea(idea);
      if (!seenTitles.current.includes(idea.title)) seenTitles.current.push(idea.title);
    } catch { /* keep the current suggestion if Grok could not be reached */ }
    finally { setNextLoading(false); }
  }

  const seconds = provider && duration !== null && provider.durations.includes(duration) ? duration : provider?.defaultDuration ?? 5;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!source || !prompt.trim() || sendingGuard.current || disabled) return;
    sendingGuard.current = true;
    setSending(true); setError('');
    try {
      if (await onMake({ category, brandName, prompt: prompt.trim(), title, sourceId: source.id, aspectRatio, duration: seconds })) {
        if (multiScene) { setPrompt(''); setTitle(''); setIdeaNotice('Clip started. Open the ideas again to choose the next scene.'); }
        else onClose();
      }
    }
    catch (reason) { setError(errorText(reason, 'The video could not be started. Please try again.')); }
    finally { sendingGuard.current = false; setSending(false); }
  }

  if (loadError) return <div className="card library-panel"><div className="error-message" role="alert">{loadError}</div></div>;
  if (!state) return <div className="card library-panel library-loading"><Loader2 size={16} className="spin"/> Loading video sources…</div>;
  if (!source || !provider) return <div className="card library-panel">
    <strong>Connect a video source first</strong>
    <p className="library-hint">Add a Kling or Grok API key under Video sources, then make videos here.</p>
    {onManageSources && <button type="button" className="primary-button" onClick={onManageSources}>Set up video sources</button>}
  </div>;
  return <form className={`card library-panel provider-${provider.id}`} onSubmit={(event) => void submit(event)} aria-label={`Make a video for ${category.name}`}>
    {(nextLoading || nextIdea) && !prompt.trim() && <div className="next-video-card" aria-label={`Suggested next video for ${category.name}`}>
      <div className="next-video-head">
        <span className="next-video-badge"><Sparkles size={13}/> Next for {category.name}{inspirational ? ' · quote background' : ''}</span>
        {nextIdea && <span className="next-video-length">{nextIdea.seconds}s</span>}
        <button type="button" className="ghost-button small-button" disabled={nextLoading || sending} onClick={() => void rerollNextIdea()}>
          <RotateCw size={13} className={nextLoading ? 'spin' : ''}/> {nextLoading ? 'Thinking…' : 'New idea'}
        </button>
      </div>
      {nextLoading && !nextIdea ? <p className="next-video-loading">Suggesting the next {category.name} video…</p>
        : nextIdea && <>
          <strong className="next-video-title">{nextIdea.title}</strong>
          <p className="next-video-desc">{nextIdea.description}</p>
          <p className="next-video-prompt">{nextIdea.prompt}</p>
          <div className="next-video-actions">
            <button type="button" className="outline-button small-button" disabled={disabled || sending} onClick={() => acceptNextIdea(nextIdea)}><Sparkles size={13}/> Use this prompt</button>
            <span className="next-video-hint">or press Tab in the box below</span>
          </div>
        </>}
    </div>}
    <label htmlFor="make-prompt">Describe the video</label>
    <GhostTextarea id="make-prompt" required autoFocus maxLength={2500} rows={3} value={prompt} suggestion={nextIdea?.prompt} onAccept={() => { if (nextIdea) acceptNextIdea(nextIdea); }} onChange={(event) => setPrompt(event.target.value)} placeholder={`What happens in this ${category.name} video? Describe the scene, style and mood.`}/>
    <button type="button" className="outline-button small-button video-suggest-button" disabled={disabled || sending || ideas.loading !== null} onClick={ideas.start}><Sparkles size={14}/> {ideas.ideas.length ? 'View video ideas' : 'Suggest video prompts'}</button>
    {ideaNotice && <p className="library-hint" role="status">{ideaNotice}</p>}
    <div className="library-make-row">
      <div><label htmlFor="make-source">Made with</label>
        <select id="make-source" value={source.id} onChange={(event) => setSourceId(event.target.value)}>{usable.map((item) => <option key={item.id} value={item.id}>{item.name} · {PROVIDERS[item.provider].name}</option>)}</select></div>
      <div><label htmlFor="make-duration">Length</label>
        <select id="make-duration" value={seconds} onChange={(event) => { const value = Number(event.target.value); setDuration(value); saveLength(value); }}>{provider.durations.map((value) => <option key={value} value={value}>{value} seconds</option>)}</select></div>
    </div>
    {showOptions ? <div className="library-make-row">
      <div><label htmlFor="make-title">Title <span>optional</span></label><input id="make-title" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="From the description"/></div>
      <div><label htmlFor="make-ratio">Shape</label><select id="make-ratio" value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)}>{ASPECT_RATIOS.map((ratio) => <option key={ratio.value} value={ratio.value}>{ratio.label}</option>)}</select></div>
    </div> : <button type="button" className="library-more" onClick={() => setShowOptions(true)}><ChevronDown size={14}/> Title and shape (portrait by default)</button>}
    <p className="library-hint">Uses {provider.model}, billed by {provider.name}. It takes a few minutes and is saved into {category.name} when ready.{inspirational ? ' Finished clips are also added to your Inspirationals base video pool.' : ''}</p>
    {error && <div className="error-message" role="alert">{error}</div>}
    <div className="library-panel-buttons"><button type="button" className="ghost-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={disabled || sending || !prompt.trim()}>{sending ? <Loader2 size={15} className="spin"/> : <Sparkles size={15}/>} Make video</button></div>
    {ideas.open && <VideoIdeasDialog ideas={ideas.ideas} loading={ideas.loading} error={ideas.error} onSelect={(idea, scene) => { setPrompt(scene.prompt); setTitle(idea.scenes.length > 1 ? `${idea.title}: Scene ${idea.scenes.indexOf(scene) + 1}` : idea.title); setDuration(scene.seconds); setMultiScene(idea.scenes.length > 1); setIdeaNotice(''); ideas.close(); }} onReroll={ideas.reroll} onRerollAll={ideas.rerollAll} onClose={ideas.close}/>}
  </form>;
}
