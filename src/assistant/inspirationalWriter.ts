import { chat, loadSettings, type ChatMessage } from './grokClient';
import type { InspirationalPacing } from '../model';
import type { PhraseDraft, TopPhrase } from '../inspirationals';

export type PhraseGenerationRequest = {
  brand: string;
  notes?: string;
  direction?: string;
  count?: number;
  /** Pacing style: 'two-beat' (1 short line -> 1 short line), 'mix' (both 2-beat & 1-beat), or 'single' (1 line). */
  pacing?: InspirationalPacing;
  /** Legacy flag kept for compatibility; used when `pacing` is omitted. */
  twoBeat?: boolean;
  /** Existing saved phrase texts to avoid repeating. */
  avoid?: string[];
  /** Highest-performing posted phrases from Results, when steering Grok toward winners. */
  topPerformers?: TopPhrase[];
};

const MAX_HOOK = 58;
const MAX_QUOTE = 90;

export const INSPIRATIONAL_GUIDE = `You write calm, effortless-to-read inspirational quote overlays for 6-10 second vertical short-form videos (TikTok, Instagram Reels, YouTube Shorts).
CRITICAL READING-SPEED RULES:
- ONE short thought per screen. NEVER put two sentences separated by a period inside the same field!
- Each screen must fit comfortably on 1-2 lines (4 to 9 words, under ${MAX_HOOK} characters for Beat 1, under ${MAX_QUOTE} characters for Beat 2 / single quote) so viewers read it easily without rushing.
- Never sound cheesy, generic, or robotic. Avoid cliches like "Believe in yourself" or "Dream big".
- Pacing modes:
  * "two-beat": "hook" is ONE short setup sentence (4-7 words), and "text" is ONE short payoff sentence (4-9 words). Together they form one smooth two-part thought. Example: {"hook":"Not every chapter needs an audience.","text":"Some growth only happens in private."}
  * "single": "hook" is empty "", and "text" is ONE short standalone sentence (6-11 words) that stays on screen the whole video.
  * "mix": roughly 60% two-beat (hook + single payoff sentence) and 40% single (empty hook + single standalone sentence).
- Include a short 1-2 word lowercase "tag" (theme/mood like "kindness", "focus", "calm", "resilience").
- Include a short social "caption" (1-2 warm sentences, no hashtags) and 3-5 concise "hashtags" (words only, no # sign).
- No hashtags inside "hook" or "text". Never wrap quotes in surrounding quotation marks.
Reply with ONLY one JSON object: {"phrases":[{"hook":"...","text":"...","tag":"...","caption":"...","hashtags":["..."]}]}.`;

export function phraseMessages(request: PhraseGenerationRequest): ChatMessage[] {
  const count = Math.max(1, Math.min(25, request.count ?? 10));
  const pacing: InspirationalPacing = request.pacing ?? (request.twoBeat === false ? 'single' : 'two-beat');
  const lines = [`Brand: ${request.brand}`];
  if (request.notes?.trim()) lines.push(`About the brand: ${request.notes.trim().slice(0, 1200)}`);
  if (request.direction?.trim()) lines.push(`Theme / vibe: ${request.direction.trim().slice(0, 800)}`);
  const pacingDesc = pacing === 'two-beat'
    ? 'two-beat (Beat 1 = one short 4-7 word setup line in "hook", Beat 2 = one short 4-9 word payoff sentence in "text"; NEVER put two sentences in "text")'
    : pacing === 'mix'
      ? 'mix (about 60% two-beat with one short line in "hook" + one short sentence in "text", and 40% single with empty "hook" + one short 6-11 word sentence in "text")'
      : 'single (empty "hook", and ONE short 6-11 word standalone sentence in "text")';
  lines.push(`Pacing mode: ${pacingDesc}.`);
  if (request.topPerformers?.length) {
    lines.push('These past quotes performed best with viewers — match their rhythm, emotional pull, and angle while writing fresh ideas:');
    for (const item of request.topPerformers) {
      const full = item.phrase.hook ? `${item.phrase.hook} -> ${item.phrase.text}` : item.phrase.text;
      lines.push(`- ${JSON.stringify(full)} (${item.views} views, ${item.likes} likes)`);
    }
  }
  if (request.avoid?.length) {
    lines.push(`Do NOT repeat or closely paraphrase any of these already-saved quotes: ${request.avoid.slice(0, 60).map((item) => JSON.stringify(item)).join(', ')}.`);
  }
  lines.push(`Write ${count} distinct inspirational phrases.`);
  return [{ role: 'system', content: INSPIRATIONAL_GUIDE }, { role: 'user', content: lines.join('\n') }];
}

function cleanLine(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/** Parses Grok's JSON reply into validated phrase drafts, or null when malformed. */
export function readGeneratedPhrases(raw: string): PhraseDraft[] | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const list = (JSON.parse(match[0]) as { phrases?: unknown }).phrases;
    if (!Array.isArray(list)) return null;
    const drafts: PhraseDraft[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const text = cleanLine(entry.text, MAX_QUOTE);
      if (!text) continue;
      const hook = cleanLine(entry.hook, MAX_HOOK);
      const tag = typeof entry.tag === 'string' ? entry.tag.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().slice(0, 24) : '';
      const caption = typeof entry.caption === 'string' ? entry.caption.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
      const hashtags = Array.isArray(entry.hashtags)
        ? [...new Set(entry.hashtags.filter((tagItem): tagItem is string => typeof tagItem === 'string').map((tagItem) => tagItem.replace(/^#+/, '').replace(/\s+/g, '').trim()).filter(Boolean))].slice(0, 6)
        : undefined;
      drafts.push({
        text,
        ...(hook ? { hook } : {}),
        ...(tag ? { tag } : {}),
        ...(caption ? { caption } : {}),
        ...(hashtags?.length ? { hashtags } : {}),
      });
    }
    return drafts.length ? drafts : null;
  } catch {
    return null;
  }
}

/** Asks Grok for a fresh batch of inspirational phrases for a brand. */
export async function generateInspirationalPhrases(request: PhraseGenerationRequest): Promise<PhraseDraft[]> {
  const messages = phraseMessages(request);
  const settings = loadSettings();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await chat(settings, messages, []);
    const parsed = readGeneratedPhrases(reply.content ?? '');
    if (parsed) return parsed;
    messages.push(
      { role: 'assistant', content: reply.content ?? '' },
      { role: 'user', content: 'Reply with ONLY the JSON object {"phrases":[...]} and no extra text.' },
    );
  }
  throw new Error('Grok did not return usable phrases. Try again.');
}
