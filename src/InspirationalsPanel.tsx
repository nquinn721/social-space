import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckSquare, ExternalLink, Film, FolderOpen, Layers, Loader2, Music, Pause, Pencil, Play, Plus, RefreshCw,
  Search, Send, Sparkles, Square, Star, Trash2, TrendingUp, X,
} from 'lucide-react';
import { getPlatform, type Brand, type BrandInspirationals, type InspirationalPacing, type InspirationalPhrase, type InspirationalStyle, type Platform, type Workspace } from './model';
import {
  brandInspirationals, buildInspirationalVideo, effectivePacing, ensureInspirationalCategory, fileLabel, mergePhrases,
  overlaysForPhrase, phraseStatus, pickClipFromPool, pickTrackFromPool, topPerformingPhrases,
  withBrandInspirationals, type PhraseLifecycle,
} from './inspirationals';
import { generateInspirationalPhrases } from './assistant/inspirationalWriter';
import {
  ANIMATIONS, COLORS, drawOverlays, drawSafeZone, drawVideoFrame, FONTS, generateVariation,
  NEUTRAL_VARIATION, POSITIONS, probeVideoDuration, renderVideo, round, SIZES, type VideoVariation,
} from './textOverlays';
import { audioPreviewUrl, chooseAudioFiles, chooseVideoFiles, isLocalVideo, openVideoFile, saveEditedVideo, showVideoInFolder, videoPreviewUrl } from './videoFileService';
import { openPostLink } from './ayrshareService';
import { whenLabel } from './postQueue';
import { compact } from './results';
import { useResults } from './useResults';
import { BrandMark, errorText } from './ui';
import './library.css';
import './inspirationals.css';

type Save = (next: Workspace, message: string) => Promise<boolean | undefined>;
type Props = {
  workspace: Workspace;
  brand: Brand;
  loaded: boolean;
  busy: boolean;
  onSave: Save;
  onManageSources?: () => void;
  onOpenSchedule?: () => void;
};

type Filter = 'all' | 'unused' | 'queued' | 'posted' | 'starred';

const STATE_TEXT: Record<PhraseLifecycle, string> = {
  unused: 'Unused',
  queued: 'Waiting in queue',
  scheduled: 'Scheduled',
  posted: 'Posted',
  failed: 'Failed',
};

const RENDERED_HEADING: Record<Exclude<PhraseLifecycle, 'unused'>, string> = {
  posted: 'Posted video',
  scheduled: 'Scheduled video',
  queued: 'Queued video',
  failed: 'Failed video',
};

/**
 * Inspirationals studio for one brand: unlimited Grok-powered phrase bank, per-phrase video picker,
 * live preview & posted video inspector, rotating clip & music pools, and single or batch Submit to queue.
 */
export default function InspirationalsPanel({ workspace, brand, loaded, busy, onSave, onManageSources, onOpenSchedule }: Props) {
  const results = useResults();
  const config = useMemo(() => brandInspirationals(workspace, brand.id), [workspace, brand.id]);
  const brandCategories = useMemo(() => (workspace.categories ?? []).filter((item) => item.brandId === brand.id), [workspace.categories, brand.id]);

  /** Eligible base videos from this brand's library (finished local files that aren't already rendered quotes). */
  const libraryClips = useMemo(() => {
    const paths = new Set<string>();
    const list: { path: string; title: string }[] = [];
    for (const video of workspace.videos ?? []) {
      if (video.brandId !== brand.id || video.generation || !isLocalVideo(video.mediaSource) || video.inspirationalId || video.textEdit) continue;
      if (!paths.has(video.mediaSource)) { paths.add(video.mediaSource); list.push({ path: video.mediaSource, title: video.title }); }
    }
    return list;
  }, [workspace.videos, brand.id]);

  /** Friendly display label for any clip path (library title when known, else file name). */
  const clipTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const video of workspace.videos ?? []) {
      if (video.brandId === brand.id && video.mediaSource && !map.has(video.mediaSource)) {
        map.set(video.mediaSource, video.title);
      }
    }
    return map;
  }, [workspace.videos, brand.id]);

  const clipLabel = (path: string) => {
    const title = clipTitleMap.get(path)?.trim();
    return title || fileLabel(path);
  };

  /** Unified list of videos Nate can pair with any inspirational: base pool first, then brand library clips. */
  const availableClips = useMemo(() => {
    const seen = new Set<string>();
    const list: { path: string; label: string; inPool: boolean }[] = [];
    for (const path of config.baseClips) {
      if (!path || seen.has(path)) continue;
      seen.add(path);
      list.push({ path, label: clipLabel(path), inPool: true });
    }
    for (const item of libraryClips) {
      if (seen.has(item.path)) continue;
      seen.add(item.path);
      list.push({ path: item.path, label: item.title || fileLabel(item.path), inPool: false });
    }
    return list;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.baseClips, libraryClips, clipTitleMap]);

  const [direction, setDirection] = useState(config.direction);
  useEffect(() => setDirection(config.direction), [config.direction]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activePhraseId, setActivePhraseId] = useState<string | null>(() => config.phrases[0]?.id ?? null);
  const [activeClip, setActiveClip] = useState<string>(() => config.baseClips[0] ?? libraryClips[0]?.path ?? '');
  const [remakePhraseId, setRemakePhraseId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draftHook, setDraftHook] = useState('');
  const [draftText, setDraftText] = useState('');
  const [draftTag, setDraftTag] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{ hook: string; text: string; tag: string; caption: string; hashtags: string } | null>(null);
  const [generating, setGenerating] = useState<'fresh' | 'top' | null>(null);
  const [batchState, setBatchState] = useState<{ done: number; total: number; current: string; share: number } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [previewSrc, setPreviewSrc] = useState('');
  const [renderedSrc, setRenderedSrc] = useState('');
  const [previewDuration, setPreviewDuration] = useState(8);
  const [playing, setPlaying] = useState(false);
  const [previewBeat, setPreviewBeat] = useState(0);
  const [previewVariation, setPreviewVariation] = useState<VideoVariation>(() => config.style.autoVary ? generateVariation() : NEUTRAL_VARIATION);

  const abortRef = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const statuses = useMemo(() => {
    const map = new Map<string, ReturnType<typeof phraseStatus>>();
    for (const phrase of config.phrases) map.set(phrase.id, phraseStatus(phrase, workspace, results.posts));
    return map;
  }, [config.phrases, workspace, results.posts]);

  const topPerformers = useMemo(() => topPerformingPhrases(workspace, brand.id, results.posts, 5), [workspace, brand.id, results.posts]);

  const counts = useMemo(() => {
    let unused = 0, queued = 0, posted = 0;
    for (const phrase of config.phrases) {
      const state = statuses.get(phrase.id)?.state ?? 'unused';
      if (state === 'unused') unused += 1;
      else if (state === 'posted') posted += 1;
      else queued += 1;
    }
    return { total: config.phrases.length, unused, queued, posted };
  }, [config.phrases, statuses]);

  const shownPhrases = useMemo(() => {
    const q = query.trim().toLowerCase();
    return config.phrases.filter((phrase) => {
      const state = statuses.get(phrase.id)?.state ?? 'unused';
      if (filter === 'unused' && state !== 'unused') return false;
      if (filter === 'queued' && state !== 'queued' && state !== 'scheduled' && state !== 'failed') return false;
      if (filter === 'posted' && state !== 'posted') return false;
      if (filter === 'starred' && !phrase.starred) return false;
      if (q && !phrase.text.toLowerCase().includes(q) && !(phrase.hook ?? '').toLowerCase().includes(q) && !(phrase.tag ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [config.phrases, statuses, filter, query]);

  const activePhrase = config.phrases.find((item) => item.id === activePhraseId) ?? shownPhrases[0] ?? config.phrases[0] ?? null;
  const activeStatus = activePhrase ? statuses.get(activePhrase.id) : undefined;
  const activeRenderedVideo = activeStatus?.video;
  const viewingRendered = Boolean(activeRenderedVideo && remakePhraseId !== activePhrase?.id);

  // Selected video for the active phrase: explicit phrase.clip -> activeClip -> first available clip.
  const availablePaths = useMemo(() => new Set(availableClips.map((item) => item.path)), [availableClips]);
  const clipForPreview = (activePhrase?.clip && availablePaths.has(activePhrase.clip) ? activePhrase.clip : '')
    || (activeClip && availablePaths.has(activeClip) ? activeClip : '')
    || (availableClips[0]?.path ?? '');

  const previewOverlays = useMemo(
    () => activePhrase ? overlaysForPhrase(activePhrase, config.style, previewDuration) : [],
    [activePhrase, config.style, previewDuration],
  );
  const overlaysRef = useRef(previewOverlays);
  overlaysRef.current = previewOverlays;
  const styleRef = useRef(config.style);
  styleRef.current = config.style;
  const variationRef = useRef(previewVariation);
  variationRef.current = config.style.autoVary ? previewVariation : NEUTRAL_VARIATION;
  const beatRef = useRef(previewBeat);
  beatRef.current = previewBeat;

  useEffect(() => {
    setPreviewBeat(0);
    setRemakePhraseId(null);
  }, [activePhrase?.id]);

  useEffect(() => {
    setPreviewBeat(0);
  }, [previewOverlays.length]);

  // Load live-preview base clip URL when composing/previewing.
  useEffect(() => {
    if (viewingRendered || !clipForPreview) { setPreviewSrc(''); return; }
    let live = true;
    videoPreviewUrl(clipForPreview)
      .then((url) => { if (live) setPreviewSrc(url); })
      .catch(() => { if (live) setPreviewSrc(''); });
    return () => { live = false; };
  }, [clipForPreview, viewingRendered]);

  // Load the actual rendered/posted video URL when inspecting a posted/scheduled/queued inspirational.
  useEffect(() => {
    if (!viewingRendered || !activeRenderedVideo) { setRenderedSrc(''); return; }
    let live = true;
    const local = isLocalVideo(activeRenderedVideo.mediaSource) ? activeRenderedVideo.mediaSource : '';
    const remote = (!local && activeRenderedVideo.mediaSource) || activeRenderedVideo.media?.url || '';
    if (local) {
      videoPreviewUrl(local)
        .then((url) => { if (live) setRenderedSrc(url); })
        .catch(() => { if (live) setRenderedSrc(remote); });
    } else {
      setRenderedSrc(remote);
    }
    return () => { live = false; };
  }, [viewingRendered, activeRenderedVideo]);

  useEffect(() => {
    setPreviewVariation(config.style.autoVary ? generateVariation() : NEUTRAL_VARIATION);
  }, [config.style.autoVary, activePhrase?.id, clipForPreview]);

  useEffect(() => {
    if (viewingRendered) return;
    let frame = 0;
    const tick = () => {
      const player = videoRef.current;
      const canvas = canvasRef.current;
      if (player && canvas && player.videoWidth) {
        if (canvas.width !== player.videoWidth || canvas.height !== player.videoHeight) {
          canvas.width = player.videoWidth;
          canvas.height = player.videoHeight;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const overlays = overlaysRef.current;
          const activeBeat = overlays[Math.min(beatRef.current, Math.max(0, overlays.length - 1))];
          // While paused, render the selected beat at its full-opacity midpoint so text is immediately visible.
          const sampleTime = player.paused && activeBeat
            ? activeBeat.start + (activeBeat.end - activeBeat.start) * 0.5
            : player.currentTime;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          drawVideoFrame(ctx, player, canvas.width, canvas.height, variationRef.current);
          drawOverlays(ctx, overlays, sampleTime, canvas.width, canvas.height);
          if (styleRef.current.showSafeZone) drawSafeZone(ctx, canvas.width, canvas.height);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [viewingRendered]);

  const disabled = !loaded || busy || batchState !== null;

  async function saveConfig(patch: Partial<BrandInspirationals>, message: string, baseWorkspace = workspaceRef.current) {
    const current = brandInspirationals(baseWorkspace, brand.id);
    const next: BrandInspirationals = { ...current, ...patch, style: { ...current.style, ...(patch.style ?? {}) } };
    return onSave(withBrandInspirationals(baseWorkspace, next), message);
  }

  function updateStyle(patch: Partial<InspirationalStyle>) {
    void saveConfig({ style: { ...config.style, ...patch } }, 'Saved inspirational style.');
  }

  /** Pairs a specific base video clip with one inspirational phrase and switches preview to it. */
  async function setPhraseClip(phraseId: string, clipPath: string) {
    if (disabled) return;
    const trimmed = clipPath.trim();
    if (trimmed) setActiveClip(trimmed);
    const nextClips = trimmed && !config.baseClips.includes(trimmed) ? [...config.baseClips, trimmed] : config.baseClips;
    const phrases = config.phrases.map((item) => item.id === phraseId ? { ...item, clip: trimmed || undefined } : item);
    await saveConfig({ baseClips: nextClips, phrases }, trimmed ? `Paired quote with ${clipLabel(trimmed)}.` : 'Set quote video to auto-rotate.');
  }

  async function generate(mode: 'fresh' | 'top') {
    if (generating || disabled) return;
    setGenerating(mode); setError(''); setNote('');
    try {
      const trimmedDirection = direction.trim();
      const pacing = effectivePacing(config.style);
      const drafts = await generateInspirationalPhrases({
        brand: brand.name,
        notes: brand.notes,
        direction: trimmedDirection,
        count: 10,
        pacing,
        twoBeat: pacing !== 'single',
        avoid: config.phrases.map((item) => item.text),
        topPerformers: mode === 'top' ? topPerformers : undefined,
      });
      const current = brandInspirationals(workspaceRef.current, brand.id);
      const { phrases, added } = mergePhrases(current.phrases, drafts);
      if (added === 0) {
        setNote('Grok returned quotes you already have saved. Try tweaking the direction and generating again.');
        return;
      }
      const saved = await saveConfig({ direction: trimmedDirection, phrases }, `Added ${added} new inspirational ${added === 1 ? 'phrase' : 'phrases'}.`);
      if (saved && phrases[0]) setActivePhraseId(phrases[0].id);
    } catch (reason) {
      setError(errorText(reason, 'Could not generate phrases with Grok.'));
    } finally {
      setGenerating(null);
    }
  }

  async function addManualPhrase(event: FormEvent) {
    event.preventDefault();
    if (!draftText.trim() || disabled) return;
    setError('');
    const { phrases, added } = mergePhrases(config.phrases, [{ hook: draftHook.trim() || undefined, text: draftText.trim(), tag: draftTag.trim() || undefined }]);
    if (added === 0) { setError('That quote is already in your phrase bank.'); return; }
    const ok = await saveConfig({ phrases }, 'Added inspirational phrase.');
    if (ok) {
      setDraftHook(''); setDraftText(''); setDraftTag(''); setAdding(false);
      if (phrases[0]) setActivePhraseId(phrases[0].id);
    }
  }

  function startEdit(phrase: InspirationalPhrase) {
    setEditingId(phrase.id);
    setEditDraft({
      hook: phrase.hook ?? '',
      text: phrase.text,
      tag: phrase.tag ?? '',
      caption: phrase.caption ?? '',
      hashtags: (phrase.hashtags ?? []).map((item) => `#${item}`).join(' '),
    });
  }

  async function savePhraseEdit(event: FormEvent, phraseId: string) {
    event.preventDefault();
    if (!editDraft || !editDraft.text.trim() || disabled) return;
    const hashtags = editDraft.hashtags.split(/[\s,]+/).map((item) => item.replace(/^#+/, '').trim()).filter(Boolean);
    const phrases = config.phrases.map((item) => item.id === phraseId ? {
      ...item,
      text: editDraft.text.trim(),
      hook: editDraft.hook.trim() || undefined,
      tag: editDraft.tag.trim() || undefined,
      caption: editDraft.caption.trim() || undefined,
      hashtags: hashtags.length ? hashtags : undefined,
    } : item);
    const ok = await saveConfig({ phrases }, 'Saved phrase changes.');
    if (ok) { setEditingId(null); setEditDraft(null); }
  }

  async function toggleStar(phrase: InspirationalPhrase) {
    const phrases = config.phrases.map((item) => item.id === phrase.id ? { ...item, starred: !item.starred } : item);
    await saveConfig({ phrases }, phrase.starred ? 'Removed star.' : 'Starred phrase.');
  }

  async function deletePhrase(phrase: InspirationalPhrase) {
    const phrases = config.phrases.filter((item) => item.id !== phrase.id);
    setSelectedIds((ids) => ids.filter((id) => id !== phrase.id));
    await saveConfig({ phrases }, 'Removed phrase from bank.');
  }

  async function addClipsFromDisk(pairWithPhraseId?: string) {
    setError('');
    try {
      const picked = await chooseVideoFiles();
      if (!picked.length) return;
      const merged = [...new Set([...config.baseClips, ...picked])];
      const phrases = pairWithPhraseId
        ? config.phrases.map((item) => item.id === pairWithPhraseId ? { ...item, clip: picked[0] } : item)
        : config.phrases;
      const ok = await saveConfig({ baseClips: merged, phrases }, `Added ${picked.length} base ${picked.length === 1 ? 'clip' : 'clips'}.`);
      if (ok) setActiveClip(picked[0]);
    } catch (reason) {
      setError(errorText(reason, 'Could not pick video files.'));
    }
  }

  async function addClipPath(path: string) {
    if (!path || config.baseClips.includes(path)) return;
    const merged = [...config.baseClips, path];
    const ok = await saveConfig({ baseClips: merged }, 'Added clip to base video pool.');
    if (ok) setActiveClip(path);
  }

  async function removeClip(path: string) {
    const next = config.baseClips.filter((item) => item !== path);
    await saveConfig({ baseClips: next }, 'Removed clip from base pool.');
    if (activeClip === path) setActiveClip(next[0] ?? libraryClips[0]?.path ?? '');
  }

  async function addMusicFromDisk() {
    setError('');
    try {
      const picked = await chooseAudioFiles();
      if (!picked.length) return;
      const merged = [...new Set([...config.audioTracks, ...picked])];
      await saveConfig({ audioTracks: merged }, `Added ${picked.length} music ${picked.length === 1 ? 'track' : 'tracks'}.`);
    } catch (reason) {
      setError(errorText(reason, 'Could not pick audio files.'));
    }
  }

  async function removeMusic(path: string) {
    await saveConfig({ audioTracks: config.audioTracks.filter((item) => item !== path) }, 'Removed music track.');
  }

  function toggleSelect(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function selectUnused(limit: number) {
    const unused = config.phrases.filter((phrase) => (statuses.get(phrase.id)?.state ?? 'unused') === 'unused').slice(0, limit).map((item) => item.id);
    setSelectedIds(unused);
  }

  /** Renders one or many phrases onto their chosen clip (or rotating pool clip) and queues them. */
  async function renderAndQueue(phrasesToRender: InspirationalPhrase[], preferredClip?: string) {
    if (!phrasesToRender.length || batchState) return;
    const poolFallback = availableClips.map((item) => item.path);
    if (!poolFallback.length) {
      setError('Pick or add at least one video first.');
      return;
    }
    setError(''); setNote('');
    const controller = new AbortController();
    abortRef.current = controller;
    let latestWorkspace = workspaceRef.current;
    const lastRenderedClip = [...(latestWorkspace.videos ?? [])]
      .filter((video) => video.brandId === brand.id && video.baseClip)
      .sort((a, b) => b.createdAt - a.createdAt)[0]?.baseClip;
    let lastClip = lastRenderedClip;
    let madeCount = 0;

    try {
      for (let index = 0; index < phrasesToRender.length; index++) {
        const phrase = phrasesToRender[index];
        const currentCfg = brandInspirationals(latestWorkspace, brand.id);
        const pool = currentCfg.baseClips.length ? currentCfg.baseClips : poolFallback;
        // Prefer the clip explicitly paired with this phrase, then the preview clip on single submits, else rotate pool.
        const explicitClip = phrase.clip || (phrasesToRender.length === 1 ? preferredClip : undefined);
        const clipPath = explicitClip || pickClipFromPool(pool, lastClip, 0);
        if (!clipPath) break;
        const trackPath = pickTrackFromPool(currentCfg.audioTracks, index);
        setBatchState({ done: index, total: phrasesToRender.length, current: phrase.text, share: 0 });
        const clipUrl = await videoPreviewUrl(clipPath);
        const audioUrl = trackPath ? await audioPreviewUrl(trackPath).catch(() => undefined) : undefined;
        const duration = await probeVideoDuration(clipUrl);
        const overlays = overlaysForPhrase(phrase, currentCfg.style, duration);
        const variation = currentCfg.style.autoVary ? generateVariation() : undefined;
        const { bytes, ext } = await renderVideo(
          clipUrl,
          { overlays },
          (share) => setBatchState({ done: index, total: phrasesToRender.length, current: phrase.text, share }),
          controller.signal,
          { variation, audioSrc: audioUrl, audioVolume: currentCfg.audioVolume },
        );
        const ensured = ensureInspirationalCategory(latestWorkspace, brand.id, currentCfg.categoryId);
        const savedPath = await saveEditedVideo(bytes, {
          brand: brand.name,
          category: ensured.category.name,
          title: phrase.text.slice(0, 60),
          ext,
        });
        const newVideo = buildInspirationalVideo({
          brandId: brand.id,
          categoryId: ensured.category.id,
          phrase,
          renderedPath: savedPath,
          baseClip: clipPath,
          overlays,
          direction: currentCfg.direction,
          createdAt: Date.now() + index,
        });
        const nextBaseClips = currentCfg.baseClips.includes(clipPath) ? currentCfg.baseClips : [...currentCfg.baseClips, clipPath];
        const updatedPhrases = currentCfg.phrases.map((item) => item.id === phrase.id ? { ...item, clip: clipPath, videoId: newVideo.id } : item);
        const nextWorkspace = withBrandInspirationals(
          { ...ensured.workspace, videos: [...(ensured.workspace.videos ?? []), newVideo] },
          { ...currentCfg, categoryId: ensured.category.id, baseClips: nextBaseClips, phrases: updatedPhrases },
        );
        const ok = await onSave(nextWorkspace, phrasesToRender.length === 1
          ? `Queued "${newVideo.title}" into ${ensured.category.name}.`
          : `Queued ${index + 1} of ${phrasesToRender.length} inspirationals.`);
        if (!ok) throw new Error('Could not save the rendered video to the workspace.');
        latestWorkspace = nextWorkspace;
        lastClip = clipPath;
        madeCount += 1;
      }
      setRemakePhraseId(null);
      setSelectedIds((ids) => ids.filter((id) => !phrasesToRender.some((phrase) => phrase.id === id)));
      setNote(`Rendered and queued ${madeCount} inspirational ${madeCount === 1 ? 'video' : 'videos'}. Social Space will schedule them across your upcoming slots automatically.`);
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        setError(errorText(reason, 'Could not render the inspirational video.'));
      } else if (madeCount > 0) {
        setNote(`Stopped after queueing ${madeCount} ${madeCount === 1 ? 'video' : 'videos'}.`);
      }
    } finally {
      abortRef.current = null;
      setBatchState(null);
    }
  }

  const selectedPhrases = config.phrases.filter((item) => selectedIds.includes(item.id));
  const missingKey = /xai|grok.*key|video source/i.test(error);
  const renderedBaseClip = activeRenderedVideo?.baseClip || activeRenderedVideo?.textEdit?.sourcePath || '';
  const renderedPlatforms = useMemo(() => {
    if (!activeRenderedVideo) return [] as { platform: Platform; state: 'posted' | 'scheduled' | 'failed'; link?: string; at?: number }[];
    const seen = new Set<Platform>();
    const list: { platform: Platform; state: 'posted' | 'scheduled' | 'failed'; link?: string; at?: number }[] = [];
    for (const platform of activeRenderedVideo.posted) {
      seen.add(platform);
      list.push({ platform, state: 'posted', link: activeRenderedVideo.links?.[platform], at: activeRenderedVideo.postedAt?.[platform] ?? activeRenderedVideo.scheduled?.[platform]?.at });
    }
    for (const [key, entry] of Object.entries(activeRenderedVideo.scheduled ?? {})) {
      const platform = key as Platform;
      if (seen.has(platform) || !entry) continue;
      seen.add(platform);
      list.push({ platform, state: entry.state, link: activeRenderedVideo.links?.[platform], at: entry.at });
    }
    return list;
  }, [activeRenderedVideo]);

  return <section className="insp-root" aria-label="Inspirationals">
    <div className="library-head">
      <div>
        <h2>Inspirationals</h2>
        <p>{counts.total === 0 ? 'Generate quotes with Grok, pick a video for each quote, and submit straight to your schedule.' : `${counts.unused} unused · ${counts.queued} queued/scheduled · ${counts.posted} posted`}</p>
      </div>
      <div className="library-actions">
        {onOpenSchedule && counts.queued > 0 && <button type="button" className="ghost-button" onClick={onOpenSchedule}><Send size={14}/> View schedule</button>}
        <button type="button" className="outline-button" disabled={disabled || generating !== null || topPerformers.length === 0}
          title={topPerformers.length === 0 ? 'Unlocks once posted inspirationals have views in Results.' : `Generate 10 new quotes modeled on your top ${topPerformers.length} performers`}
          onClick={() => void generate('top')}>
          {generating === 'top' ? <Loader2 size={15} className="spin"/> : <TrendingUp size={15}/>} More like my top {topPerformers.length || 5}
        </button>
        <button type="button" className="primary-button" disabled={disabled || generating !== null} onClick={() => void generate('fresh')}>
          {generating === 'fresh' ? <Loader2 size={15} className="spin"/> : <Sparkles size={15}/>} {generating === 'fresh' ? 'Writing quotes…' : 'Generate 10 phrases'}
        </button>
      </div>
    </div>

    <div className="card insp-direction-bar">
      <label className="insp-direction-field">
        <span>Quote vibe &amp; direction for Grok</span>
        <input value={direction} maxLength={400} disabled={disabled} placeholder={`e.g. Gentle kindness quotes for ${brand.name} — warm, real, never cheesy`}
          onChange={(event) => setDirection(event.target.value)}
          onBlur={() => { if (direction.trim() !== config.direction) void saveConfig({ direction: direction.trim() }, 'Saved inspirational direction.'); }}/>
      </label>
      <label className="insp-category-field">
        <span>Save videos into</span>
        <select value={config.categoryId ?? ''} disabled={disabled}
          onChange={(event) => void saveConfig({ categoryId: event.target.value || undefined }, 'Updated inspirational category.')}>
          <option value="">Auto (&quot;Inspirationals&quot;)</option>
          {brandCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </label>
    </div>

    {note && <div className="notice" role="status"><span>{note}</span><button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setNote('')}><X size={14}/></button></div>}
    {error && <div className="error-message" role="alert">
      <span>{error}</span>
      {missingKey && onManageSources && <button type="button" className="outline-button small-button" onClick={onManageSources}>Set up Grok key</button>}
    </div>}

    <div className="insp-grid">
      <div className="card insp-bank" aria-label="Phrase bank">
        <div className="insp-bank-head">
          <div className="segmented mini" role="group" aria-label="Filter phrases">
            {([['all', `All ${counts.total}`], ['unused', `Unused ${counts.unused}`], ['queued', `Queued ${counts.queued}`], ['posted', `Posted ${counts.posted}`], ['starred', 'Starred']] as [Filter, string][]).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
          <button type="button" className="outline-button small-button" disabled={disabled} onClick={() => setAdding((value) => !value)}>
            <Plus size={14}/> Add phrase
          </button>
        </div>

        <div className="insp-bank-tools">
          <label className="search-input">
            <span className="sr-only">Search phrases</span>
            <Search size={14}/>
            <input type="search" placeholder="Search quotes or tags" value={query} onChange={(event) => setQuery(event.target.value)}/>
          </label>
          <div className="insp-batch-picks">
            <button type="button" className="ghost-button small-button" disabled={disabled || counts.unused === 0} onClick={() => selectUnused(7)}>Select 7 unused</button>
            <button type="button" className="ghost-button small-button" disabled={disabled || counts.unused === 0} onClick={() => selectUnused(14)}>Select 14 unused</button>
            {selectedIds.length > 0 && <button type="button" className="ghost-button small-button" onClick={() => setSelectedIds([])}>Clear ({selectedIds.length})</button>}
          </div>
        </div>

        {adding && <form className="insp-add-form" onSubmit={(event) => void addManualPhrase(event)}>
          <div className="field-row">
            <div><label htmlFor="insp-new-hook">Hook (optional, Beat 1)</label><input id="insp-new-hook" maxLength={65} value={draftHook} placeholder="Read this if today felt heavy…" onChange={(event) => setDraftHook(event.target.value)}/></div>
            <div><label htmlFor="insp-new-tag">Tag (optional)</label><input id="insp-new-tag" maxLength={24} value={draftTag} placeholder="calm" onChange={(event) => setDraftTag(event.target.value)}/></div>
          </div>
          <label htmlFor="insp-new-text">Inspirational quote</label>
          <textarea id="insp-new-text" rows={2} maxLength={180} required value={draftText} placeholder="Write your quote here" onChange={(event) => setDraftText(event.target.value)}/>
          <div className="heading-buttons">
            <button className="primary-button small-button" disabled={disabled || !draftText.trim()}>Save phrase</button>
            <button type="button" className="ghost-button small-button" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>}

        {shownPhrases.length === 0 ? <div className="empty-state insp-empty">
          <strong>{counts.total === 0 ? 'No phrases saved yet' : 'No phrases match this filter'}</strong>
          <p>{counts.total === 0 ? 'Click Generate 10 phrases to fill your bank with Grok, or add your own quotes.' : 'Try switching filters or clearing the search box.'}</p>
        </div> : <ul className="insp-phrase-list" aria-label="Saved phrases">
          {shownPhrases.map((phrase) => {
            const info = statuses.get(phrase.id) ?? { state: 'unused' as const, metrics: { views: 0, likes: 0, comments: 0, shares: 0 }, hasMetrics: false, platforms: [] };
            const checked = selectedIds.includes(phrase.id);
            const isActive = activePhrase?.id === phrase.id;
            const isEditing = editingId === phrase.id && editDraft;
            const canWatch = Boolean(info.video && isLocalVideo(info.video.mediaSource));
            const socialNames = info.platforms.map((platform) => getPlatform(platform).name).join(', ');
            const scheduleNote = info.state === 'scheduled' && info.scheduledAt
              ? `${whenLabel(info.scheduledAt)}${socialNames ? ` · ${socialNames}` : ''}`
              : info.state === 'posted' && socialNames ? socialNames : '';
            const usedClipPath = info.video?.baseClip || info.video?.textEdit?.sourcePath || '';
            const chosenClip = phrase.clip && availablePaths.has(phrase.clip) ? phrase.clip : '';
            return <li key={phrase.id} className={`insp-phrase ${isActive ? 'active' : ''} state-${info.state}`}>
              {isEditing ? <form className="insp-edit-form" onSubmit={(event) => void savePhraseEdit(event, phrase.id)}>
                <div className="field-row">
                  <div><label htmlFor={`edit-hook-${phrase.id}`}>Hook (Beat 1)</label><input id={`edit-hook-${phrase.id}`} maxLength={65} value={editDraft.hook} onChange={(event) => setEditDraft({ ...editDraft, hook: event.target.value })}/></div>
                  <div><label htmlFor={`edit-tag-${phrase.id}`}>Tag</label><input id={`edit-tag-${phrase.id}`} maxLength={24} value={editDraft.tag} onChange={(event) => setEditDraft({ ...editDraft, tag: event.target.value })}/></div>
                </div>
                <label htmlFor={`edit-quote-${phrase.id}`}>Quote</label>
                <textarea id={`edit-quote-${phrase.id}`} rows={2} maxLength={180} value={editDraft.text} onChange={(event) => setEditDraft({ ...editDraft, text: event.target.value })}/>
                <div className="field-row">
                  <div><label htmlFor={`edit-caption-${phrase.id}`}>Post caption</label><input id={`edit-caption-${phrase.id}`} maxLength={300} value={editDraft.caption} onChange={(event) => setEditDraft({ ...editDraft, caption: event.target.value })}/></div>
                  <div><label htmlFor={`edit-tags-${phrase.id}`}>Hashtags</label><input id={`edit-tags-${phrase.id}`} maxLength={200} value={editDraft.hashtags} onChange={(event) => setEditDraft({ ...editDraft, hashtags: event.target.value })}/></div>
                </div>
                <div className="heading-buttons">
                  <button className="primary-button small-button" disabled={disabled || !editDraft.text.trim()}>Save</button>
                  <button type="button" className="ghost-button small-button" onClick={() => { setEditingId(null); setEditDraft(null); }}>Cancel</button>
                </div>
              </form> : <>
                <button type="button" className="icon-button insp-check" aria-label={`Select "${phrase.text}"`} aria-pressed={checked} onClick={() => toggleSelect(phrase.id)}>
                  {checked ? <CheckSquare size={16}/> : <Square size={16}/>}
                </button>
                <div className="insp-phrase-body" onClick={() => { setActivePhraseId(phrase.id); if (chosenClip) setActiveClip(chosenClip); }}>
                  {phrase.hook && <span className="insp-hook">{phrase.hook}</span>}
                  <p className="insp-quote">{phrase.text}</p>
                  <div className="insp-meta">
                    <span className={`insp-pill state-${info.state}`}>{STATE_TEXT[info.state]}</span>
                    {scheduleNote && <span className="insp-schedule-note">{scheduleNote}</span>}
                    {usedClipPath && <span className="insp-clip-pill" title={usedClipPath}><Film size={11}/> {clipLabel(usedClipPath)}</span>}
                    {phrase.tag && <span className="insp-tag">#{phrase.tag}</span>}
                    {info.hasMetrics && <span className="insp-metrics">{compact(info.metrics.views)} views · {compact(info.metrics.likes)} likes</span>}
                  </div>
                  {info.state === 'unused' && availableClips.length > 0 && (
                    <div className="insp-row-clip" onClick={(event) => event.stopPropagation()}>
                      <Film size={12}/>
                      <label htmlFor={`clip-${phrase.id}`} className="sr-only">Video for &ldquo;{phrase.text}&rdquo;</label>
                      <select id={`clip-${phrase.id}`} aria-label={`Video for "${phrase.text}"`} value={chosenClip} disabled={disabled}
                        onChange={(event) => { setActivePhraseId(phrase.id); void setPhraseClip(phrase.id, event.target.value); }}>
                        <option value="">Auto ({availableClips.length === 1 ? availableClips[0].label : 'rotate pool'})</option>
                        {availableClips.map((item) => <option key={item.path} value={item.path}>{item.label}</option>)}
                      </select>
                    </div>
                  )}
                </div>
                <div className="insp-phrase-actions">
                  <button type="button" className={`icon-button ${phrase.starred ? 'starred' : ''}`} aria-label={phrase.starred ? 'Unstar phrase' : 'Star phrase'} onClick={() => void toggleStar(phrase)}><Star size={14}/></button>
                  <button type="button" className="icon-button" aria-label={`Edit "${phrase.text}"`} disabled={disabled} onClick={() => startEdit(phrase)}><Pencil size={14}/></button>
                  {canWatch ? <button type="button" className="outline-button small-button" title="Watch rendered video"
                    onClick={() => void openVideoFile(info.video!.mediaSource).catch((reason) => setError(errorText(reason, 'Could not open the rendered video.')))}>
                    <Play size={12}/> Watch
                  </button> : <button type="button" className="outline-button small-button" disabled={disabled || !availableClips.length} title={!availableClips.length ? 'Add a base video clip first' : 'Render with chosen video and submit to queue'}
                    onClick={() => void renderAndQueue([phrase], chosenClip || clipForPreview)}>
                    <Send size={12}/> Queue
                  </button>}
                  <button type="button" className="icon-button" aria-label={`Delete "${phrase.text}"`} disabled={disabled} onClick={() => void deletePhrase(phrase)}><Trash2 size={14}/></button>
                </div>
              </>}
            </li>;
          })}
        </ul>}
      </div>

      <aside className="insp-studio" aria-label="Video preview and pools">
        {viewingRendered && activeRenderedVideo && activePhrase && activeStatus ? (
          <div className="card insp-preview-card insp-posted-card" aria-label="Posted video details">
            <div className="insp-preview-head">
              <div className="insp-posted-title">
                <strong>{RENDERED_HEADING[activeStatus.state as Exclude<PhraseLifecycle, 'unused'>]}</strong>
                <span className={`insp-pill state-${activeStatus.state}`}>{STATE_TEXT[activeStatus.state]}</span>
              </div>
              {isLocalVideo(activeRenderedVideo.mediaSource) && (
                <div className="heading-buttons">
                  <button type="button" className="ghost-button small-button" title="Open in default player"
                    onClick={() => void openVideoFile(activeRenderedVideo.mediaSource).catch((reason) => setError(errorText(reason)))}>
                    <ExternalLink size={12}/> Open
                  </button>
                  <button type="button" className="ghost-button small-button" title="Show in File Explorer"
                    onClick={() => void showVideoInFolder(activeRenderedVideo.mediaSource).catch((reason) => setError(errorText(reason)))}>
                    <FolderOpen size={12}/>
                  </button>
                </div>
              )}
            </div>

            <div className="insp-stage">
              {renderedSrc ? (
                <video key={renderedSrc} src={renderedSrc} controls playsInline loop className="insp-rendered-video" aria-label={`Posted video for "${activePhrase.text}"`}/>
              ) : (
                <div className="insp-stage-empty">
                  <Film size={24}/>
                  <span>{isLocalVideo(activeRenderedVideo.mediaSource) ? 'Video playback loads in the desktop app.' : 'Video file is on another PC.'}</span>
                </div>
              )}
            </div>

            <div className="insp-posted-info">
              {renderedBaseClip && (
                <div className="insp-posted-clip">
                  <Film size={13}/>
                  <div>
                    <small>Posted with video</small>
                    <strong title={renderedBaseClip}>{clipLabel(renderedBaseClip)}</strong>
                  </div>
                </div>
              )}
              {renderedPlatforms.length > 0 && (
                <div className="insp-posted-platforms">
                  {renderedPlatforms.map(({ platform, state, link, at }) => {
                    const label = state === 'posted' ? 'Live' : state === 'scheduled' && at ? whenLabel(at) : state === 'failed' ? 'Failed' : 'Scheduled';
                    const content = <><BrandMark platform={platform} small/><span>{getPlatform(platform).name}</span><small>{label}</small></>;
                    return link
                      ? <button key={platform} type="button" className={`insp-platform-chip state-${state} clickable`} onClick={() => void openPostLink(link).catch((reason) => setError(errorText(reason)))}>{content}</button>
                      : <span key={platform} className={`insp-platform-chip state-${state}`}>{content}</span>;
                  })}
                </div>
              )}
              {activeStatus.hasMetrics && (
                <p className="insp-posted-metrics">
                  {compact(activeStatus.metrics.views)} views · {compact(activeStatus.metrics.likes)} likes · {compact(activeStatus.metrics.comments)} comments
                </p>
              )}
              <button type="button" className="outline-button small-button" disabled={disabled} onClick={() => setRemakePhraseId(activePhrase.id)}>
                <Sparkles size={13}/> Pair with another video
              </button>
            </div>
          </div>
        ) : (
          <div className="card insp-preview-card">
            <div className="insp-preview-head">
              <strong>Live preview</strong>
              <div className="heading-buttons">
                {remakePhraseId && activePhrase && <button type="button" className="ghost-button small-button" onClick={() => setRemakePhraseId(null)}>Back to posted video</button>}
                {config.style.autoVary && <button type="button" className="ghost-button small-button" title="Preview a new subtle anti-duplicate variation" onClick={() => setPreviewVariation(generateVariation())}><RefreshCw size={12}/> Vary</button>}
                <button type="button" className="ghost-button small-button" disabled={!previewSrc} onClick={() => { const v = videoRef.current; if (!v) return; if (v.paused) void v.play(); else v.pause(); }}>
                  {playing ? <Pause size={12}/> : <Play size={12}/>} {playing ? 'Pause' : 'Play'}
                </button>
              </div>
            </div>
            <div className="insp-stage">
              {previewSrc ? <>
                <video ref={videoRef} src={previewSrc} loop muted playsInline className="insp-hidden-video"
                  onLoadedMetadata={() => { if (videoRef.current?.duration && Number.isFinite(videoRef.current.duration)) setPreviewDuration(round(videoRef.current.duration)); }}
                  onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}/>
                <canvas ref={canvasRef} className="insp-canvas" aria-label="Inspirational video preview"/>
              </> : <div className="insp-stage-empty">
                <Film size={24}/>
                <span>{availableClips.length ? 'Preview loads in the desktop app.' : 'Pick or add a video below to preview and queue quotes.'}</span>
              </div>}
            </div>
            {previewOverlays.length > 0 && <div className="insp-beats" role="group" aria-label="Preview beats">
              {previewOverlays.map((beat, index) => {
                const selected = Math.min(previewBeat, previewOverlays.length - 1) === index;
                return <button key={beat.id} type="button" className={selected ? 'insp-beat on' : 'insp-beat'} aria-pressed={selected}
                  onClick={() => {
                    setPreviewBeat(index);
                    if (videoRef.current) videoRef.current.currentTime = playing ? beat.start : beat.start + (beat.end - beat.start) * 0.5;
                  }}>
                  <span>{previewOverlays.length === 1 ? 'Quote' : `Beat ${index + 1}`}</span>
                  <small>{beat.start.toFixed(1)}–{beat.end.toFixed(1)}s</small>
                </button>;
              })}
            </div>}
            {previewOverlays[Math.min(previewBeat, Math.max(0, previewOverlays.length - 1))] && (
              <p className="footnote insp-preview-caption">
                &ldquo;{previewOverlays[Math.min(previewBeat, previewOverlays.length - 1)].text}&rdquo;
              </p>
            )}

            <div className="insp-pair-box">
              <label htmlFor="insp-active-clip" className="insp-pair-label">Video for this inspirational</label>
              <div className="insp-pair-row">
                <select id="insp-active-clip" aria-label="Video for this inspirational" value={clipForPreview} disabled={disabled || !availableClips.length}
                  onChange={(event) => {
                    const next = event.target.value;
                    setActiveClip(next);
                    if (activePhrase) void setPhraseClip(activePhrase.id, next);
                  }}>
                  {availableClips.length === 0 ? <option value="">No videos yet — add one</option>
                    : availableClips.map((item) => <option key={item.path} value={item.path}>{item.label}</option>)}
                </select>
                <button type="button" className="outline-button small-button" disabled={disabled} title="Pick a video file from your PC"
                  onClick={() => void addClipsFromDisk(activePhrase?.id)}>
                  <Plus size={13}/> File
                </button>
              </div>
              {batchState ? <div className="insp-progress" role="status">
                <div className="insp-progress-head">
                  <span><Loader2 size={14} className="spin"/> Rendering {batchState.done + 1} of {batchState.total} ({Math.round(batchState.share * 100)}%)</span>
                  <button type="button" className="ghost-button small-button" onClick={() => abortRef.current?.abort()}>Stop</button>
                </div>
                <div className="insp-progress-bar"><span style={{ width: `${Math.round(((batchState.done + batchState.share) / batchState.total) * 100)}%` }}/></div>
                <small>{batchState.current}</small>
              </div> : (
                <button type="button" className="primary-button insp-submit-primary" disabled={disabled || !activePhrase || !clipForPreview}
                  onClick={() => activePhrase && void renderAndQueue([activePhrase], clipForPreview)}>
                  <Send size={15}/> {remakePhraseId ? 'Submit new copy to queue' : 'Submit to queue'}
                </button>
              )}
            </div>
          </div>
        )}

        {selectedPhrases.length > 0 && (
          <div className="card insp-submit-card">
            {batchState ? <div className="insp-progress" role="status">
              <div className="insp-progress-head">
                <span><Loader2 size={14} className="spin"/> Rendering {batchState.done + 1} of {batchState.total} ({Math.round(batchState.share * 100)}%)</span>
                <button type="button" className="ghost-button small-button" onClick={() => abortRef.current?.abort()}>Stop</button>
              </div>
              <div className="insp-progress-bar"><span style={{ width: `${Math.round(((batchState.done + batchState.share) / batchState.total) * 100)}%` }}/></div>
              <small>{batchState.current}</small>
            </div> : <div className="insp-submit-buttons">
              <button type="button" className="primary-button" disabled={disabled || !availableClips.length}
                onClick={() => void renderAndQueue(selectedPhrases)}>
                <Layers size={15}/> Batch render &amp; queue ({selectedPhrases.length})
              </button>
              <p className="footnote">Uses each quote&apos;s chosen video (or rotates your pool for quotes set to Auto).</p>
            </div>}
          </div>
        )}

        <div className="card insp-pool-card">
          <div className="insp-pool-head">
            <strong><Film size={14}/> Base video pool ({config.baseClips.length})</strong>
            <button type="button" className="outline-button small-button" disabled={disabled} onClick={() => void addClipsFromDisk()}><Plus size={13}/> Add videos</button>
          </div>
          {libraryClips.filter((item) => !config.baseClips.includes(item.path)).length > 0 && <div className="insp-library-pick">
            <label htmlFor="insp-lib-clip" className="sr-only">Add from Videos library</label>
            <select id="insp-lib-clip" value="" disabled={disabled} onChange={(event) => { if (event.target.value) void addClipPath(event.target.value); }}>
              <option value="">+ Add clip from this brand&apos;s Videos…</option>
              {libraryClips.filter((item) => !config.baseClips.includes(item.path)).map((item) => (
                <option key={item.path} value={item.path}>{item.title} ({fileLabel(item.path)})</option>
              ))}
            </select>
          </div>}
          {config.baseClips.length === 0 ? <p className="footnote">Pick 1 video (or 4–8 clips to rotate automatically so TikTok &amp; Reels never flag duplicate footage).</p>
            : <ul className="insp-chip-list">{config.baseClips.map((clip) => <li key={clip} className={clip === clipForPreview ? 'active' : ''}>
              <button type="button" className="insp-chip-main" onClick={() => { setActiveClip(clip); if (activePhrase && !viewingRendered) void setPhraseClip(activePhrase.id, clip); }} title={clip}>{fileLabel(clip)}</button>
              <button type="button" className="icon-button" aria-label={`Remove ${fileLabel(clip)}`} disabled={disabled} onClick={() => void removeClip(clip)}><X size={12}/></button>
            </li>)}</ul>}
        </div>

        <div className="card insp-pool-card">
          <div className="insp-pool-head">
            <strong><Music size={14}/> Music pool ({config.audioTracks.length})</strong>
            <button type="button" className="outline-button small-button" disabled={disabled} onClick={() => void addMusicFromDisk()}><Plus size={13}/> Add tracks</button>
          </div>
          {config.audioTracks.length === 0 ? <p className="footnote">Optional: add royalty-free ambient tracks to rotate background audio automatically.</p> : <>
            <ul className="insp-chip-list">{config.audioTracks.map((track) => <li key={track}>
              <span className="insp-chip-main" title={track}>{fileLabel(track)}</span>
              <button type="button" className="icon-button" aria-label={`Remove ${fileLabel(track)}`} disabled={disabled} onClick={() => void removeMusic(track)}><X size={12}/></button>
            </li>)}</ul>
            <label className="insp-volume">
              <span>Music volume ({Math.round(config.audioVolume * 100)}%)</span>
              <input type="range" min={0} max={100} value={Math.round(config.audioVolume * 100)} disabled={disabled}
                onChange={(event) => void saveConfig({ audioVolume: Number(event.target.value) / 100 }, 'Saved music volume.')}/>
            </label>
          </>}
        </div>

        <div className="card insp-style-card" aria-label="Quote style preset">
          <strong>Style &amp; anti-duplicate preset</strong>
          <div className="insp-style-row">
            <label>Font <select value={config.style.font} disabled={disabled} onChange={(event) => updateStyle({ font: event.target.value as InspirationalStyle['font'] })}>{FONTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label>Color <select value={config.style.color} disabled={disabled} onChange={(event) => updateStyle({ color: event.target.value as InspirationalStyle['color'] })}>{COLORS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label>Animation <select value={config.style.animation} disabled={disabled} onChange={(event) => updateStyle({ animation: event.target.value as InspirationalStyle['animation'] })}>{ANIMATIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          </div>
          <div className="insp-style-row">
            <div className="segmented mini" role="group" aria-label="Quote position">{POSITIONS.map((item) => <button key={item.id} type="button" aria-pressed={config.style.position === item.id} disabled={disabled} onClick={() => updateStyle({ position: item.id })}>{item.label}</button>)}</div>
            <div className="segmented mini" role="group" aria-label="Quote size">{SIZES.map((item) => <button key={item.id} type="button" aria-pressed={config.style.size === item.id} disabled={disabled} onClick={() => updateStyle({ size: item.id })}>{item.label}</button>)}</div>
            <div className="segmented mini" role="group" aria-label="Quote look">
              <button type="button" aria-pressed={config.style.style === 'outline'} disabled={disabled} onClick={() => updateStyle({ style: 'outline' })}>Outline</button>
              <button type="button" aria-pressed={config.style.style === 'box'} disabled={disabled} onClick={() => updateStyle({ style: 'box' })}>Box</button>
            </div>
          </div>
          <div className="insp-pacing-row">
            <span>Quote pacing</span>
            <div className="segmented mini" role="group" aria-label="Quote pacing">
              {([['two-beat', '2-beat'], ['mix', 'Mix'], ['single', '1-beat']] as [InspirationalPacing, string][]).map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={effectivePacing(config.style) === mode} disabled={disabled}
                  onClick={() => updateStyle({ pacing: mode, twoBeat: mode !== 'single' })}>{label}</button>
              ))}
            </div>
          </div>
          <label className="toggle-row"><input type="checkbox" checked={config.style.autoVary} disabled={disabled} onChange={(event) => updateStyle({ autoVary: event.target.checked })}/> Auto micro-variations (zoom, flip, speed, trim)</label>
          <label className="toggle-row"><input type="checkbox" checked={config.style.showSafeZone} disabled={disabled} onChange={(event) => updateStyle({ showSafeZone: event.target.checked })}/> Show Reels / TikTok / Shorts safe area</label>
        </div>
      </aside>
    </div>
  </section>;
}
