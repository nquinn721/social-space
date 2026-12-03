import type { TextAnimation, TextColor, TextEdit, TextFont, TextOverlay, TextPosition, TextSize } from './model';

/** Text on a video: what it says, when it shows, and how it comes in. Drawn the same way in the preview and the saved file. */
export const ANIMATIONS: { id: TextAnimation; label: string }[] = [
  { id: 'fade', label: 'Fade' },
  { id: 'pop', label: 'Pop' },
  { id: 'slide', label: 'Slide up' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'none', label: 'None' },
];
export const POSITIONS: { id: TextPosition; label: string }[] = [{ id: 'top', label: 'Top' }, { id: 'middle', label: 'Middle' }, { id: 'bottom', label: 'Bottom' }];
export const SIZES: { id: TextSize; label: string }[] = [{ id: 'small', label: 'S' }, { id: 'medium', label: 'M' }, { id: 'large', label: 'L' }];
export const FONTS: { id: TextFont; label: string }[] = [
  { id: 'sans', label: 'Clean' },
  { id: 'serif', label: 'Serif' },
  { id: 'display', label: 'Bold' },
];
export const COLORS: { id: TextColor; label: string; hex: string }[] = [
  { id: 'white', label: 'White', hex: '#ffffff' },
  { id: 'warm', label: 'Cream', hex: '#fff4de' },
  { id: 'gold', label: 'Gold', hex: '#ffd86b' },
];
export const TEXT_LIMIT = 200;
/** How long text takes to come in and go out, in seconds. */
const IN = 0.45;
const OUT = 0.3;
/** Font height as a share of the video's width, so text looks the same on any resolution. */
const SIZE_SCALE: Record<TextSize, number> = { small: 0.055, medium: 0.075, large: 0.1 };
const Y: Record<TextPosition, number> = { top: 0.24, middle: 0.48, bottom: 0.72 };

const FONT_TEMPLATE: Record<TextFont, string> = {
  sans: '800 {size}px "Segoe UI", Inter, system-ui, sans-serif',
  serif: '700 {size}px Georgia, "Times New Roman", serif',
  display: '900 {size}px Impact, "Arial Black", "Segoe UI Black", sans-serif',
};
const COLOR_HEX: Record<TextColor, string> = { white: '#ffffff', warm: '#fff4de', gold: '#ffd86b' };

/** Subtle visual/timing variation applied per render so reused background footage has a fresh visual fingerprint. */
export type VideoVariation = {
  zoom: number;
  panX: number;
  panY: number;
  flipX: boolean;
  speed: number;
  trimStart: number;
  trimEnd: number;
  brightness: number;
  contrast: number;
  saturate: number;
  scrim: number;
};

export const NEUTRAL_VARIATION: VideoVariation = {
  zoom: 1, panX: 0, panY: 0, flipX: false, speed: 1, trimStart: 0, trimEnd: 0,
  brightness: 1, contrast: 1, saturate: 1, scrim: 0,
};

/** Generates a tasteful, subtle anti-duplicate micro-variation for one rendered inspirational video. */
export function generateVariation(random: () => number = Math.random): VideoVariation {
  const between = (min: number, max: number) => Math.round((min + random() * (max - min)) * 100) / 100;
  return {
    zoom: between(1.03, 1.09),
    panX: between(-0.7, 0.7),
    panY: between(-0.7, 0.7),
    flipX: random() < 0.45,
    speed: between(0.96, 1.04),
    trimStart: between(0, 0.35),
    trimEnd: between(0, 0.3),
    brightness: between(0.96, 1.05),
    contrast: between(0.98, 1.07),
    saturate: between(0.94, 1.08),
    scrim: between(0.14, 0.24),
  };
}

/** Draws a video frame with optional zoom, pan, mirror flip, subtle color grade, and readability scrim. */
export function drawVideoFrame(ctx: CanvasRenderingContext2D, video: CanvasImageSource, width: number, height: number, variation?: VideoVariation) {
  const v = variation ?? NEUTRAL_VARIATION;
  ctx.save();
  if (v.brightness !== 1 || v.contrast !== 1 || v.saturate !== 1) {
    ctx.filter = `brightness(${v.brightness}) contrast(${v.contrast}) saturate(${v.saturate})`;
  }
  const zoom = Math.max(1, v.zoom);
  const drawW = width * zoom;
  const drawH = height * zoom;
  const maxShiftX = (drawW - width) / 2;
  const maxShiftY = (drawH - height) / 2;
  const offsetX = -maxShiftX + clamp(v.panX, -1, 1) * maxShiftX;
  const offsetY = -maxShiftY + clamp(v.panY, -1, 1) * maxShiftY;
  if (v.flipX) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
  ctx.restore();
  if (v.scrim > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${clamp(v.scrim, 0, 0.5)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

/** Draws TikTok / Reels / Shorts UI safe-zone guides in the preview only (never baked into saved videos). */
export function drawSafeZone(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const left = width * 0.06;
  const right = width * 0.84;
  const top = height * 0.14;
  const bottom = height * 0.78;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 86, 130, 0.14)';
  ctx.fillRect(0, 0, width, top);
  ctx.fillRect(0, bottom, width, height - bottom);
  ctx.fillRect(right, top, width - right, bottom - top);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = Math.max(1.5, width * 0.004);
  ctx.setLineDash([Math.max(6, width * 0.018), Math.max(4, width * 0.012)]);
  ctx.strokeRect(left, top, right - left, bottom - top);
  ctx.setLineDash([]);
  ctx.font = `600 ${Math.max(12, Math.round(width * 0.028))}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Safe area (Reels / TikTok / Shorts)', left + 8, top + 8);
  ctx.restore();
}

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;
const easeOutBack = (x: number) => { const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };

export type OverlayFrame = { alpha: number; scale: number; offsetY: number; chars: number };

/** How a text looks at second t: hidden (null), or its opacity, scale, slide (share of height) and how many letters show. */
export function overlayFrame(overlay: TextOverlay, t: number): OverlayFrame | null {
  if (!overlay.text.trim() || t < overlay.start || t >= overlay.end) return null;
  const length = overlay.end - overlay.start;
  const inTime = Math.min(IN, length / 3);
  const outTime = Math.min(OUT, length / 4);
  const enter = inTime > 0 ? clamp((t - overlay.start) / inTime) : 1;
  const leave = outTime > 0 ? clamp((overlay.end - t) / outTime) : 1;
  const chars = Array.from(overlay.text).length;
  const frame: OverlayFrame = { alpha: leave, scale: 1, offsetY: 0, chars };
  switch (overlay.animation) {
    case 'fade': frame.alpha = Math.min(enter, leave); break;
    case 'pop': frame.alpha = Math.min(clamp(enter * 2), leave); frame.scale = 0.6 + 0.4 * easeOutBack(enter); break;
    case 'slide': frame.alpha = Math.min(enter, leave); frame.offsetY = 0.06 * (1 - easeOutCubic(enter)); break;
    case 'typewriter': {
      const typing = Math.max(0.3, Math.min(chars * 0.05, length * 0.6));
      frame.chars = Math.min(chars, Math.ceil(chars * clamp((t - overlay.start) / typing)));
      break;
    }
    default: break;
  }
  return frame;
}

type Measure = { measureText: (text: string) => { width: number } };
/** Breaks text into lines that fit maxWidth, keeping the writer's own line breaks. */
export function wrapText(ctx: Measure, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/** Draws every text showing at second t onto a canvas the size of the video. */
export function drawOverlays(ctx: CanvasRenderingContext2D, overlays: TextOverlay[], t: number, width: number, height: number) {
  for (const overlay of overlays) {
    const frame = overlayFrame(overlay, t);
    if (!frame || frame.alpha <= 0) continue;
    const size = Math.round(width * SIZE_SCALE[overlay.size]);
    ctx.save();
    ctx.font = FONT_TEMPLATE[overlay.font ?? 'sans'].replace('{size}', String(size));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const full = wrapText(ctx, overlay.text.trim(), width * 0.78);
    // Typewriter lays out the full text first so the lines don't jump while letters appear.
    let left = frame.chars;
    const lines = full.map((line) => { const letters = Array.from(line); const shown = letters.slice(0, Math.max(0, left)).join(''); left -= letters.length + 1; return shown; });
    const lineHeight = size * 1.18;
    const cx = width / 2;
    const cy = height * (Y[overlay.position] + frame.offsetY);
    ctx.globalAlpha = frame.alpha;
    ctx.translate(cx, cy);
    ctx.scale(frame.scale, frame.scale);
    const top = -((full.length - 1) * lineHeight) / 2;
    if (overlay.style === 'box') {
      const widest = Math.max(...full.map((line) => ctx.measureText(line).width));
      const padX = size * 0.45, padY = size * 0.3;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
      roundRect(ctx, -widest / 2 - padX, top - lineHeight / 2 - padY, widest + padX * 2, full.length * lineHeight + padY * 2, size * 0.3);
      ctx.fill();
    }
    lines.forEach((line, index) => {
      if (!line) return;
      const y = top + index * lineHeight;
      if (overlay.style !== 'box') {
        ctx.lineWidth = Math.max(2, size * 0.16);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.strokeText(line, 0, y);
      }
      ctx.fillStyle = COLOR_HEX[overlay.color ?? 'white'];
      ctx.fillText(line, 0, y);
    });
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A new text from `start` (seconds), two and a half seconds long or to the end of the video. */
export function newOverlay(start: number, duration: number, text = '', end?: number): TextOverlay {
  const from = clamp(round(start), 0, Math.max(0, duration - 0.5));
  return { id: crypto.randomUUID(), text, start: from, end: round(Math.min(duration, end ?? from + 2.5)), animation: 'fade', position: 'middle', size: 'medium', style: 'outline' };
}
export const round = (seconds: number) => Math.round(seconds * 10) / 10;

/** Problems that stop the video from being saved, in plain words. */
export function overlayProblems(overlays: TextOverlay[], duration: number): string[] {
  if (!overlays.some((overlay) => overlay.text.trim())) return ['Add some text first.'];
  const problems: string[] = [];
  overlays.forEach((overlay, index) => {
    if (!overlay.text.trim()) return;
    if (overlay.end <= overlay.start) problems.push(`Text ${index + 1} ends before it starts.`);
    else if (duration && overlay.start >= duration) problems.push(`Text ${index + 1} starts after the video ends.`);
  });
  return problems;
}

/**
 * Where the shots change, found by comparing small frames a quarter second apart. Returns the scenes as
 * [start, end] in seconds. A video with no cuts is one scene.
 */
export function scenesFromDifferences(differences: number[], step: number, duration: number): [number, number][] {
  const cuts: number[] = [];
  const sorted = [...differences].sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const threshold = Math.max(28, typical * 3);
  differences.forEach((difference, index) => {
    const at = round((index + 1) * step);
    if (difference >= threshold && at > 0.6 && duration - at > 0.6 && (!cuts.length || at - cuts[cuts.length - 1] >= 0.8)) cuts.push(at);
  });
  const edges = [0, ...cuts, round(duration)];
  return edges.slice(0, -1).map((start, index) => [start, edges[index + 1]]);
}

/**
 * The moments text goes on: each scene, with long scenes split into beats of about three seconds,
 * so an eight second clip with no cuts still gets a few lines.
 */
export function textBeats(scenes: [number, number][]): [number, number][] {
  const beats: [number, number][] = [];
  for (const [start, end] of scenes) {
    const parts = Math.max(1, Math.round((end - start) / 3.2));
    const each = (end - start) / parts;
    for (let index = 0; index < parts; index += 1) beats.push([round(start + each * index), round(index === parts - 1 ? end : start + each * (index + 1))]);
  }
  return beats.slice(0, 12);
}

const SAMPLE_STEP = 0.25;
/** Finds a video's scenes by seeking through it once. Falls back to one scene if frames can't be read. */
export async function detectScenes(src: string, duration: number): Promise<[number, number][]> {
  const whole: [number, number][] = [[0, round(duration)]];
  try {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.preload = 'auto';
    video.src = src;
    await once(video, 'loadeddata');
    const canvas = document.createElement('canvas');
    canvas.width = 48; canvas.height = 48;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return whole;
    let previous: Uint8ClampedArray | null = null;
    const differences: number[] = [];
    for (let t = 0; t < duration; t += SAMPLE_STEP) {
      video.currentTime = t;
      await once(video, 'seeked');
      ctx.drawImage(video, 0, 0, 48, 48);
      const pixels = ctx.getImageData(0, 0, 48, 48).data;
      if (previous) {
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) sum += Math.abs(pixels[i] - previous[i]) + Math.abs(pixels[i + 1] - previous[i + 1]) + Math.abs(pixels[i + 2] - previous[i + 2]);
        differences.push(sum / (pixels.length / 4) / 3);
      }
      previous = pixels;
    }
    video.removeAttribute('src'); video.load();
    return scenesFromDifferences(differences, SAMPLE_STEP, duration);
  } catch { return whole; }
}

function once(target: HTMLMediaElement, event: string, timeoutMs = 15000) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { cleanup(); reject(new Error('The video stopped responding.')); }, timeoutMs);
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('This video could not be read.')); };
    const cleanup = () => { window.clearTimeout(timer); target.removeEventListener(event, done); target.removeEventListener('error', failed); };
    target.addEventListener(event, done, { once: true });
    target.addEventListener('error', failed, { once: true });
  });
}

/** The best format this app's browser can record: MP4 when it can (what the socials want), else WebM. */
export function recordingFormat(isSupported: (type: string) => boolean = (type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
  const options = [
    { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  return options.find((option) => isSupported(option.mime)) ?? null;
}

/** Reads a video's duration in seconds, falling back to `fallback` if metadata doesn't load in time. */
export function probeVideoDuration(src: string, fallback = 8): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    const done = (value: number) => { video.removeAttribute('src'); video.load(); resolve(value); };
    const timer = window.setTimeout(() => done(fallback), 8000);
    video.onloadedmetadata = () => { window.clearTimeout(timer); done(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : fallback); };
    video.onerror = () => { window.clearTimeout(timer); done(fallback); };
    video.src = src;
  });
}

export type RenderOptions = {
  /** Subtle visual/timing variation for anti-duplicate background reuse. */
  variation?: VideoVariation;
  /** Optional local audio track URL mixed into the recording. */
  audioSrc?: string;
  /** Background music volume (0..1, default 0.35). */
  audioVolume?: number;
};

/**
 * Plays the video once from the start into a hidden canvas with the text drawn on every frame, records it with its
 * sound (plus optional rotating background music and subtle micro-variations), and returns the new file's bytes.
 * Takes as long as the video; the app needs to stay open.
 */
export async function renderVideo(
  src: string,
  edit: Pick<TextEdit, 'overlays'>,
  onProgress: (share: number) => void,
  signal?: AbortSignal,
  options: RenderOptions = {},
): Promise<{ bytes: Uint8Array; ext: string }> {
  const format = recordingFormat();
  if (!format) throw new Error('This PC cannot record video in the app. Update Microsoft Edge WebView2 and try again.');
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.playsInline = true;
  video.src = src;
  await once(video, 'loadeddata', 30000);
  const width = video.videoWidth, height = video.videoHeight, duration = video.duration;
  if (!width || !height || !Number.isFinite(duration)) throw new Error('This video could not be read.');
  const variation = options.variation;
  const maxTrim = Math.max(0, (duration - 2.2) / 2);
  const trimStart = variation ? Math.min(variation.trimStart, maxTrim) : 0;
  const endTime = variation ? Math.max(trimStart + 0.5, duration - Math.min(variation.trimEnd, maxTrim)) : duration;
  const span = Math.max(0.1, endTime - trimStart);
  if (variation?.speed) video.playbackRate = clamp(variation.speed, 0.85, 1.15);

  let music: HTMLAudioElement | null = null;
  if (options.audioSrc) {
    music = document.createElement('audio');
    music.crossOrigin = 'anonymous';
    music.preload = 'auto';
    music.loop = true;
    music.src = options.audioSrc;
    try { await once(music, 'loadeddata', 15000); } catch { music = null; }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the video.');
  const stream = canvas.captureStream(30);
  // The sound goes only into the recording, not out of the speakers.
  const audio = new AudioContext();
  const out = audio.createMediaStreamDestination();
  let connectedAudio = false;
  try {
    const sound = audio.createMediaElementSource(video);
    const gain = audio.createGain();
    gain.gain.value = music ? 0.45 : 1;
    sound.connect(gain);
    gain.connect(out);
    connectedAudio = true;
  } catch { /* A video without sound records without it. */ }
  if (music) {
    try {
      const track = audio.createMediaElementSource(music);
      const gain = audio.createGain();
      gain.gain.value = clamp(options.audioVolume ?? 0.35, 0, 1);
      track.connect(gain);
      gain.connect(out);
      connectedAudio = true;
    } catch { music = null; }
  }
  if (connectedAudio) out.stream.getAudioTracks().forEach((track) => stream.addTrack(track));

  const recorder = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: Math.min(16_000_000, Math.round(width * height * 30 * 0.25)), audioBitsPerSecond: 160_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  let running = true;
  let finishTrim: (() => void) | null = null;
  const draw = () => {
    const elapsed = Math.max(0, video.currentTime - trimStart);
    drawVideoFrame(ctx, video, width, height, variation);
    drawOverlays(ctx, edit.overlays, elapsed, width, height);
    onProgress(clamp(elapsed / span));
    if (endTime < duration - 0.05 && video.currentTime >= endTime) finishTrim?.();
  };
  // Drive canvas frames at a steady 30 fps (rather than waiting for source video frames, which can dip
  // below TikTok's 23 fps minimum on slower AI clips or slight playbackRate variations).
  let frameTimer: number | null = null;
  try {
    video.currentTime = trimStart;
    if (trimStart > 0) await once(video, 'seeked', 5000).catch(() => undefined);
    draw();
    await audio.resume();
    recorder.start(1000);
    frameTimer = window.setInterval(() => { if (running) draw(); }, 1000 / 30);
    const ended = new Promise<void>((resolve, reject) => {
      finishTrim = resolve;
      video.onended = () => resolve();
      video.onerror = () => reject(new Error('The video stopped playing while it was being saved.'));
      signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
    });
    void ended.catch(() => undefined);
    if (music) { music.currentTime = 0; void music.play().catch(() => undefined); }
    await video.play();
    await ended;
    draw();
  } finally {
    running = false;
    if (frameTimer !== null) window.clearInterval(frameTimer);
    video.pause();
    if (music) { music.pause(); music.removeAttribute('src'); music.load(); }
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    void audio.close();
    video.removeAttribute('src'); video.load();
  }
  onProgress(1);
  const blob = new Blob(chunks, { type: format.mime });
  if (!blob.size) throw new Error('Nothing was recorded. Keep the app open while it saves, then try again.');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: format.ext };
}
