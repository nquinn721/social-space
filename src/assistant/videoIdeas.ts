import { chat, loadSettings, type ChatMessage } from './grokClient';

export const VIDEO_IDEA_COUNT = 5;
export const VIDEO_PROMPT_LIMIT = 2500;
const MAX_SCENES = 4;

export type VideoIdeaScene = { prompt: string; seconds: number };
export type VideoIdea = { title: string; description: string; scenes: VideoIdeaScene[] };
export type NextVideoIdea = { title: string; description: string; prompt: string; seconds: number };
export type VideoIdeaRequest = {
  brand: string;
  notes: string;
  category: string;
  durations: number[];
  count?: number;
  exclude?: string[];
  /** Existing videos in this category so new prompts stay on-theme without repeating them. */
  existingVideos?: { title: string; prompt?: string }[];
  /** True when the category holds background clips for Inspirational quote overlays. */
  inspirational?: boolean;
  /** Optional quote direction/vibe from the brand's Inspirationals tab. */
  inspirationalDirection?: string;
  /** Sample quotes from the brand's phrase bank so visual mood matches the quotes. */
  sampleQuotes?: string[];
  /** When true, ask for 1-scene self-contained clips ready to generate in a single click. */
  singleScene?: boolean;
};

const INSPIRATIONAL_NAME = /inspirational|quote|affirmation|motivation|mindful/i;

/** Splits CamelCase/slug category names ("InspirationalBunny" -> "InspirationalBunny (Inspirational Bunny)") so Grok uses every word. */
export function formatCategoryLabel(name: string): string {
  const clean = name.trim();
  const spaced = clean
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return spaced && spaced.toLowerCase() !== clean.toLowerCase() ? `${clean} (${spaced})` : clean;
}

/** Whether a category is used for Inspirational quote-overlay background videos. */
export function isInspirationalCategory(categoryName: string, categoryId?: string, linkedInspirationalCategoryId?: string): boolean {
  if (categoryId && linkedInspirationalCategoryId && categoryId === linkedInspirationalCategoryId) return true;
  return INSPIRATIONAL_NAME.test(categoryName);
}

/** Picks the best default clip length for a request (loopable ~8s for inspirationals, longest otherwise). */
function preferredDuration(durations: number[], inspirational?: boolean): number {
  if (!durations.length) return 8;
  if (!inspirational) return Math.max(...durations);
  const inSweetSpot = durations.filter((seconds) => seconds >= 6 && seconds <= 10);
  if (inSweetSpot.includes(8)) return 8;
  if (inSweetSpot.length) return inSweetSpot[0];
  return Math.min(...durations);
}

export function videoIdeaMessages(request: VideoIdeaRequest): ChatMessage[] {
  const count = request.count ?? VIDEO_IDEA_COUNT;
  const categoryLabel = formatCategoryLabel(request.category);
  const targetSeconds = preferredDuration(request.durations, request.inspirational);
  const existing = (request.existingVideos ?? []).slice(0, 12).map((video) => {
    const snippet = video.prompt?.trim() ? ` — ${video.prompt.trim().slice(0, 120)}` : '';
    return `- ${video.title.trim()}${snippet}`;
  });
  const quotes = (request.sampleQuotes ?? []).map((quote) => quote.trim()).filter(Boolean).slice(0, 5);
  const inspirationalRules = request.inspirational
    ? ' This category is for Inspirational quote-overlay background reels: design slow, hypnotic, loopable 9:16 vertical scenes that directly showcase the category subject in the lower half/third, with richer moody lighting (twilight, golden hour, rainy dusk, warm fireflies, misty pines, soft lamp glow) and clean uncluttered darker negative space in the upper third so white/cream overlaid quotes pop effortlessly. Never include on-screen text, captions, watermarks, sudden cuts, or spoken dialogue.'
    : '';
  const sceneRule = request.singleScene
    ? 'Return exactly 1 self-contained scene per idea (scenes array length 1) so the user can generate the next clip in one click.'
    : `Each idea may have 1 to ${MAX_SCENES} scenes; every scene is generated separately, so specify a full prompt and one of the available lengths for each.`;
  const lengthRule = request.inspirational
    ? `Prefer ${targetSeconds} seconds (a tight loopable background clip) unless the scene truly needs another available length.`
    : `Use the longest length (${targetSeconds} seconds) for every scene unless the idea truly needs a shorter clip.`;

  const lines = [
    `Create exactly ${count} ${count === 1 ? 'video idea' : 'video ideas'} for ${request.brand}.`,
    `Primary category (MANDATORY focus): ${categoryLabel}. Every idea MUST unmistakably match this category's exact subject, mood, and visual world — never drift to generic unrelated topics.`,
    `Brand context: ${request.notes || 'Not provided'}.`,
    request.inspirationalDirection?.trim() ? `Quote vibe & direction: ${request.inspirationalDirection.trim()}.` : '',
    quotes.length ? `Sample quotes that will sit over clips in this category:\n${quotes.map((q) => `- "${q}"`).join('\n')}` : '',
    existing.length ? `Already made in ${request.category} (match this category's world, and propose a fresh new scene/moment — do NOT repeat these):\n${existing.join('\n')}` : '',
    `Available clip lengths in seconds: ${request.durations.join(', ')}. ${lengthRule} ${sceneRule}`,
    `Reply as {"ideas":[{"title":"...","description":"One short sentence explaining the concept","scenes":[{"prompt":"...","seconds":${targetSeconds}}]}]}.`,
    request.exclude?.length ? `Avoid repeating titles: ${JSON.stringify(request.exclude)}.` : '',
  ].filter(Boolean);

  return [
    { role: 'system', content: `You create distinct, scroll-stopping short-form social video prompts tightly matched to a brand's specific category. Return only JSON. Each scene must be a complete standalone AI video prompt, including action, subject, setting, camera movement, lighting, atmosphere and ambient sound. Keep each scene to one main subject doing one clear action, and describe every animal or person with correct, consistent anatomy: exactly one head and one body each, never duplicated, merged or stacked characters. Never use existing franchises or real people.${inspirationalRules}` },
    { role: 'user', content: lines.join('\n') },
  ];
}

export function readVideoIdeas(text: string, request: VideoIdeaRequest): VideoIdea[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new Error('Grok returned ideas that could not be read. Try again.'); }
  const raw = (parsed as { ideas?: unknown })?.ideas;
  if (!Array.isArray(raw) || raw.length !== (request.count ?? VIDEO_IDEA_COUNT)) throw new Error('Grok did not return the requested number of ideas. Try again.');
  const seen = new Set((request.exclude ?? []).map((item) => item.trim().toLowerCase()));
  return raw.map((item: unknown) => {
    const value = item as Partial<VideoIdea> | null;
    const title = typeof value?.title === 'string' ? value.title.trim().slice(0, 120) : '';
    const description = typeof value?.description === 'string' ? value.description.trim().slice(0, 700) : '';
    const scenes = Array.isArray(value?.scenes) ? value.scenes.map((scene) => ({ prompt: typeof scene?.prompt === 'string' ? scene.prompt.trim() : '', seconds: Number(scene?.seconds) })) : [];
    const key = title.toLowerCase();
    if (!title || !description || seen.has(key) || !scenes.length || scenes.length > MAX_SCENES || scenes.some((scene) => !scene.prompt || scene.prompt.length > VIDEO_PROMPT_LIMIT || !request.durations.includes(scene.seconds))) throw new Error('Grok returned an incomplete idea or an unsupported clip length. Try again.');
    seen.add(key);
    return { title, description, scenes };
  });
}

export async function suggestVideoIdeas(request: VideoIdeaRequest): Promise<VideoIdea[]> {
  const reply = await chat(loadSettings(), videoIdeaMessages(request), []);
  return readVideoIdeas(reply.content, request);
}

/** Suggests a single category-tailored next video ready to generate in one click. */
export async function suggestNextVideo(request: Omit<VideoIdeaRequest, 'count' | 'singleScene'>): Promise<NextVideoIdea> {
  const [idea] = await suggestVideoIdeas({ ...request, count: 1, singleScene: true });
  return { title: idea.title, description: idea.description, prompt: idea.scenes[0].prompt, seconds: idea.scenes[0].seconds };
}

const nextCache = new Map<string, Promise<NextVideoIdea>>();

/** Caches the auto-suggested next video per category key so reopening Make a video is instant. */
export function cachedNextVideoSuggestion(key: string, request: Omit<VideoIdeaRequest, 'count' | 'singleScene'>): Promise<NextVideoIdea> {
  let pending = nextCache.get(key);
  if (!pending) {
    pending = suggestNextVideo(request).catch((reason) => { nextCache.delete(key); throw reason; });
    nextCache.set(key, pending);
  }
  return pending;
}

/** Replaces the cached suggestion for `key` with a fresh reroll. */
export function refreshNextVideoSuggestion(key: string, request: Omit<VideoIdeaRequest, 'count' | 'singleScene'>): Promise<NextVideoIdea> {
  nextCache.delete(key);
  return cachedNextVideoSuggestion(key, request);
}

export function clearNextVideoCache() {
  nextCache.clear();
}
