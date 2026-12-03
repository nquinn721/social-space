import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import { getPlatform, type Brand, type Platform, type PostingSettings, type SlotContent, type Video, type Workspace } from './model';
import { BrandMark, errorText } from './ui';
import {
  ALL_WEEKDAYS, brandLanes, DAILY_LIMIT, HORIZON_DAYS, isTime, notReady, postingSettings,
  reorderBrandQueue, SLOT_CONTENT_OPTIONS, videoContentKind, WEEKDAY_LABELS, whenLabel, type QueueLane,
} from './postQueue';
import { fileLabel } from './inspirationals';
import { useBrandStatuses } from './brandStatus';
import { useNow } from './useNow';
import { videoPartLabel } from './series';
import { useAyrshare } from './useAyrshare';
import './queue.css';

type SlotDraft = { time: string; kind: SlotContent };

/** The day's posting times (up to DAILY_LIMIT), optional per-slot content mix, active weekdays, and clip spacing. */
export function PostingTimes({
  times,
  settings,
  disabled,
  onSave,
  onSaveSettings,
}: {
  times: string[];
  settings?: PostingSettings;
  disabled: boolean;
  onSave?: (times: string[]) => void;
  onSaveSettings?: (next: PostingSettings) => void;
}) {
  const initialSlots = (): SlotDraft[] => times.map((time, index) => ({ time, kind: settings?.slotKinds?.[index] ?? 'any' }));
  const [slots, setSlots] = useState<SlotDraft[]>(initialSlots);
  const [days, setDays] = useState<number[]>(() => settings?.days?.length ? [...settings.days] : [...ALL_WEEKDAYS]);
  const [avoidSameClip, setAvoidSameClip] = useState<boolean>(() => settings?.avoidSameClipInRow !== false);
  const savedKey = JSON.stringify({ times, kinds: settings?.slotKinds ?? [], days: settings?.days ?? ALL_WEEKDAYS, avoid: settings?.avoidSameClipInRow !== false });
  useEffect(() => {
    setSlots(times.map((time, index) => ({ time, kind: settings?.slotKinds?.[index] ?? 'any' })));
    setDays(settings?.days?.length ? [...settings.days] : [...ALL_WEEKDAYS]);
    setAvoidSameClip(settings?.avoidSameClipInRow !== false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const sorted = [...slots].sort((a, b) => a.time.localeCompare(b.time));
  const valid = slots.length > 0 && slots.every((item) => isTime(item.time)) && new Set(slots.map((item) => item.time)).size === slots.length && days.length > 0;
  const normalizedDays = days.length === 7 ? undefined : [...days].sort((a, b) => a - b);
  const normalizedKinds = sorted.some((item) => item.kind !== 'any') ? sorted.map((item) => item.kind) : undefined;
  const draftKey = JSON.stringify({ times: sorted.map((item) => item.time), kinds: normalizedKinds ?? [], days: normalizedDays ?? ALL_WEEKDAYS, avoid: avoidSameClip });
  const changed = draftKey !== savedKey;

  function toggleDay(day: number) {
    setDays((current) => current.includes(day)
      ? (current.length > 1 ? current.filter((item) => item !== day) : current)
      : [...current, day].sort((a, b) => a - b));
  }

  function commit() {
    if (!valid) return;
    const nextTimes = sorted.map((item) => item.time);
    if (onSaveSettings) {
      onSaveSettings({
        autoSchedule: settings?.autoSchedule ?? true,
        times: nextTimes,
        ...(normalizedDays ? { days: normalizedDays } : {}),
        ...(normalizedKinds ? { slotKinds: normalizedKinds } : {}),
        ...(avoidSameClip ? {} : { avoidSameClipInRow: false }),
      });
    } else if (onSave) {
      onSave(nextTimes);
    }
  }

  const showAdvanced = Boolean(onSaveSettings);
  return <div className="posting-rules" aria-label="Posting schedule rules">
    <div className="posting-times" aria-label="Posting times">
      <CalendarClock size={15}/><span>Posts go out at</span>
      {slots.map((slot, index) => <span key={index} className="posting-time">
        <input type="time" aria-label={`Posting time ${index + 1}`} value={slot.time} disabled={disabled}
          onChange={(event) => setSlots(slots.map((item, at) => at === index ? { ...item, time: event.target.value } : item))}/>
        {showAdvanced && <select aria-label={`Slot ${index + 1} content type`} value={slot.kind} disabled={disabled}
          onChange={(event) => setSlots(slots.map((item, at) => at === index ? { ...item, kind: event.target.value as SlotContent } : item))}>
          {SLOT_CONTENT_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>}
        {slots.length > 1 && <button type="button" className="icon-button" aria-label={`Remove ${slot.time}`} disabled={disabled}
          onClick={() => setSlots(slots.filter((_, at) => at !== index))}><X size={12}/></button>}
      </span>)}
      {slots.length < DAILY_LIMIT && <button type="button" className="ghost-button small-button" disabled={disabled}
        onClick={() => {
          const fallback = ['09:00', '13:00', '18:00', '20:00'].find((candidate) => !slots.some((item) => item.time === candidate)) ?? '20:00';
          setSlots([...slots, { time: fallback, kind: 'any' }]);
        }}><Plus size={13}/> Add a time</button>}
      {changed && <button type="button" className="outline-button small-button" disabled={disabled || !valid} onClick={commit}>Save schedule</button>}
    </div>
    {showAdvanced && <div className="posting-days-row">
      <div className="weekday-picks" role="group" aria-label="Posting days">
        {WEEKDAY_LABELS.map((label, index) => <button key={label} type="button" className={days.includes(index) ? 'day-pill on' : 'day-pill'} aria-pressed={days.includes(index)} disabled={disabled} onClick={() => toggleDay(index)}>{label}</button>)}
      </div>
      <label className="toggle-row">
        <input type="checkbox" checked={avoidSameClip} disabled={disabled} onChange={(event) => setAvoidSameClip(event.target.checked)}/>
        Avoid same base clip back-to-back
      </label>
    </div>}
  </div>;
}

type LaneActions = { onCancel: (videoId: string, platform: Platform) => void; onRetry: (videoId: string, platform: Platform) => void };

/** One brand's socials: what is scheduled when, what failed, and what still waits. */
export function BrandQueue({ brand, lanes, workspace, now, onOpenBrand, inBrand, ...actions }: { brand: Brand; lanes: QueueLane[]; workspace: Workspace; now: number; onOpenBrand: (brandId: string, tab?: 'content' | 'accounts') => void; /** On the brand's own page: no title or Open button. */ inBrand?: boolean } & LaneActions) {
  const unready = notReady(workspace, brand.id, lanes.map((lane) => lane.platform));
  const making = unready.filter((video) => video.generation).length;
  const fixing = unready.length - making;
  return <section className="card queue-brand" aria-label={`${brand.name} queue`}>
    <div className="card-title queue-brand-head">
      <div><h2>{inBrand ? 'Each social' : brand.name}</h2>{unready.length > 0 && <p>{[making && `${making} being made`, fixing && `${fixing} need${fixing === 1 ? 's' : ''} a file or post details first`].filter(Boolean).join(' · ')}</p>}</div>
      {!inBrand && <button type="button" className="ghost-button small-button" onClick={() => onOpenBrand(brand.id)}>Open videos</button>}
    </div>
    {lanes.length === 0 ? <p className="library-hint">No socials linked on Ayrshare yet. Link them on the Socials tab.</p> : <ul className="queue-lanes">
      {lanes.map((lane) => <Lane key={lane.platform} lane={lane} workspace={workspace} now={now} onFix={() => onOpenBrand(brand.id, 'accounts')} {...actions}/>)}
    </ul>}
  </section>;
}

function Lane({ lane, workspace, now, onFix, onCancel, onRetry }: { lane: QueueLane; workspace: Workspace; now: number; onFix: () => void } & LaneActions) {
  const ayrshare = useAyrshare();
  const name = getPlatform(lane.platform).name;
  const part = (id: string) => { const video = workspace.videos?.find((item) => item.id === id); return video ? videoPartLabel(workspace, video) : null; };
  const summary = !lane.status.canPost ? lane.status.label
    : [lane.scheduled.length && `${lane.scheduled.length} scheduled`, lane.waiting.length && `${lane.waiting.length} waiting`].filter(Boolean).join(' · ') || 'Nothing waiting';
  return <li className={`queue-lane tone-${lane.status.canPost ? (lane.failed.length ? 'problem' : 'ok') : lane.status.tone}`}>
    <BrandMark platform={lane.platform} small/>
    <div className="queue-lane-name"><strong>{name}</strong><small>{summary}</small></div>
    <div className="queue-pips" aria-label={`${lane.today} of ${DAILY_LIMIT} today`} title="Posts today, up or scheduled">
      {Array.from({ length: DAILY_LIMIT }, (_, index) => <span key={index} className={index < lane.today ? 'filled' : ''}/>)}
      <small>{lane.today}/{DAILY_LIMIT} today</small>
    </div>
    <div className="queue-next">
      {!lane.status.canPost && <><small>{lane.status.detail}</small>{lane.status.action && <button type="button" className="dest-button" onClick={onFix}>{lane.status.action.short}</button>}</>}
      {(lane.scheduled.length > 0 || lane.failed.length > 0) && <ol className="queue-posts">
        {lane.failed.map((video) => <li key={video.id} className="failed" title={video.scheduled?.[lane.platform]?.error}>
          {part(video.id) && <span className="series-badge">{part(video.id)}</span>}<span className="queue-post-title">{video.title}</span>
          <small className="danger-text">Failed: {video.scheduled?.[lane.platform]?.error ?? 'Ayrshare could not post it.'}</small>
          <button type="button" className="ghost-button small-button" onClick={() => onRetry(video.id, lane.platform)}><RotateCcw size={12}/> Retry</button>
        </li>)}
        {lane.scheduled.slice(0, DAILY_LIMIT * 2).map((video) => <li key={video.id}>
          {part(video.id) && <span className="series-badge">{part(video.id)}</span>}<span className="queue-post-title">{video.title}</span>
          <small>{whenLabel(video.scheduled![lane.platform]!.at, now)}</small>
          <button type="button" className="ghost-button small-button" aria-label={`Cancel ${video.title} on ${name}`} disabled={ayrshare.isSending(video.id, lane.platform)} onClick={() => onCancel(video.id, lane.platform)}><X size={12}/> Cancel</button>
        </li>)}
        {lane.scheduled.length > DAILY_LIMIT * 2 && <li className="more"><small>and {lane.scheduled.length - DAILY_LIMIT * 2} more scheduled, the last {whenLabel(lane.scheduled[lane.scheduled.length - 1].scheduled![lane.platform]!.at, now)}</small></li>}
      </ol>}
      {lane.status.canPost && lane.waiting.length > 0 && <small>{lane.waiting.length} waiting{lane.lastAt !== null ? `, all out by ${whenLabel(lane.lastAt, now)}` : ''}</small>}
      {lane.status.canPost && lane.scheduled.length === 0 && lane.failed.length === 0 && lane.waiting.length === 0 && <small>Nothing waiting.</small>}
    </div>
  </li>;
}

const KIND_LABEL: Record<ReturnType<typeof videoContentKind>, string> = {
  inspirational: 'Inspirational',
  story: 'Story',
  video: 'Video',
};

/** A brand's Schedule tab: two-layer queue controls, each social's Ayrshare lanes, and reorderable waiting queue. */
export default function BrandSchedule({
  workspace,
  brand,
  loaded = true,
  busy = false,
  onSave,
  onOpenBrand,
}: {
  workspace: Workspace;
  brand: Brand;
  loaded?: boolean;
  busy?: boolean;
  onSave?: (next: Workspace, message: string) => Promise<boolean | undefined>;
  onOpenBrand: (brandId: string, tab?: 'content' | 'accounts') => void;
}) {
  const now = useNow();
  const ayrshare = useAyrshare();
  const statuses = useBrandStatuses(workspace, brand.id);
  const lanes = useMemo(() => brandLanes(workspace, brand.id, statuses, now), [workspace, brand.id, statuses, now]);
  const settings = postingSettings(workspace);
  const [error, setError] = useState('');
  const act = (action: () => Promise<void>) => { setError(''); action().catch((reason) => setError(errorText(reason))); };

  // Deduplicated waiting videos across linked socials in queue order so Nate can reorder them once for all socials.
  const waitingQueue = useMemo(() => {
    const seen = new Set<string>();
    const list: Video[] = [];
    for (const lane of lanes) {
      for (const video of lane.waiting) {
        if (!seen.has(video.id)) { seen.add(video.id); list.push(video); }
      }
    }
    return list;
  }, [lanes]);

  const totalScheduled = lanes.reduce((sum, lane) => Math.max(sum, lane.scheduled.length), 0);

  function moveWaiting(index: number, delta: number) {
    if (!onSave) return;
    const target = index + delta;
    if (target < 0 || target >= waitingQueue.length) return;
    const ids = waitingQueue.map((item) => item.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    void onSave(reorderBrandQueue(workspace, brand.id, ids), 'Updated waiting queue order.');
  }

  return <>
    {error && <div className="error-message" role="alert">{error}</div>}
    {onSave && <section className="card queue-settings" aria-label="Schedule cadence">
      <div className="queue-settings-row">
        <label className="toggle-row">
          <input type="checkbox" checked={settings.autoSchedule} disabled={!loaded || busy}
            onChange={(event) => void onSave({ ...workspace, posting: { ...settings, autoSchedule: event.target.checked } }, event.target.checked ? 'Automatic scheduling is on.' : 'Automatic scheduling is off.')}/>
          Auto-feed waiting videos to Ayrshare
        </label>
        <span className="footnote">
          {waitingQueue.length} waiting locally · {totalScheduled} scheduled in Ayrshare (feeds up to {HORIZON_DAYS} days ahead automatically)
        </span>
      </div>
      <PostingTimes times={settings.times} settings={settings} disabled={!loaded || busy}
        onSaveSettings={(next) => void onSave({ ...workspace, posting: next }, 'Posting schedule saved. New posts use it.')}/>
    </section>}
    <BrandQueue brand={brand} lanes={lanes} workspace={workspace} now={now} inBrand onOpenBrand={onOpenBrand}
      onCancel={(videoId, platform) => act(() => ayrshare.cancel(videoId, platform))} onRetry={(videoId, platform) => act(() => ayrshare.retry(videoId, platform))}/>
    {waitingQueue.length > 0 && <section className="card queue-waiting" aria-label="Waiting queue">
      <div className="card-title">
        <div>
          <h2>Waiting queue ({waitingQueue.length})</h2>
          <p>Queue as many videos as you want here. Social Space automatically schedules them into Ayrshare as upcoming slots open.</p>
        </div>
      </div>
      <ol className="waiting-list">
        {waitingQueue.map((video, index) => {
          const kind = videoContentKind(video);
          const part = videoPartLabel(workspace, video);
          return <li key={video.id} className="waiting-item">
            <span className="waiting-rank">{index + 1}</span>
            <div className="waiting-main">
              <strong>{video.title}</strong>
              <small>
                <span className={`kind-badge kind-${kind}`}>{kind === 'inspirational' && <Sparkles size={11}/>} {part || KIND_LABEL[kind]}</span>
                {video.baseClip && <span>Clip: {fileLabel(video.baseClip)}</span>}
              </small>
            </div>
            {onSave && waitingQueue.length > 1 && <div className="waiting-actions">
              <button type="button" className="icon-button" aria-label={`Move ${video.title} up`} disabled={busy || index === 0} onClick={() => moveWaiting(index, -1)}><ArrowUp size={14}/></button>
              <button type="button" className="icon-button" aria-label={`Move ${video.title} down`} disabled={busy || index === waitingQueue.length - 1} onClick={() => moveWaiting(index, 1)}><ArrowDown size={14}/></button>
            </div>}
          </li>;
        })}
      </ol>
    </section>}
  </>;
}
