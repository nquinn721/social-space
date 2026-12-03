import { chat, loadSettings, type ChatMessage } from './grokClient';
import type { PhraseDraft, TopPhrase } from '../inspirationals';

export type PhraseGenerationRequest = {
  brand: string;
  notes?: string;
  direction?: string;
  count?: number;
  twoBeat?: boolean;
  /** Existing saved phrase texts to avoid repeating. */
  avoid?: string[];
  /** Highest-performing posted phrases from Results, when steering Grok toward winners. */
  topPerformers?: TopPhrase[];
};

const MAX_HOOK = 65;
const MAX_QUOTE = 150;

export const INSPIRATIONAL_GUIDE = `You write short, shareable inspirational quote overlays for vertical short-form videos (TikTok, Instagram Reels, YouTube Shorts).
Rules:
- Keep every quote punchy, human, emotionally resonant, and easy to read in 3-5 seconds (under ${MAX_QUOTE} characters).
- Never sound cheesy, generic, or robotic. Avoid cliches like "Believe in yourself" or "Dream big".
- When 2-beat mode is requested, include a short scroll-stopping "hook" (3-7 words, under ${MAX_HOOK} characters) that leads naturally into "text" (the payoff quote). When 2-beat mode is off, omit or leave "hook" empty.
- Include a short 1-2 word lowercase "tag" (theme/mood like "kindness", "focus", "calm", "resilience").
- Include a short social "caption" (1-2 warm sentences, no hashtags) and 3-5 concise "hashtags" (words only, no # sign).
- No hashtags inside "hook" or "text". Never wrap quotes in surrounding quotation marks.
Reply with ONLY one JSON object: {"phrases":[{"hook":"...","text":"...","tag":"...","caption":"...","hashtags":["..."]}]}.`;

export function phraseMessages(request: PhraseGenerationRequest): ChatMessage[] {
  const count = Math.max(1, Math.min(25, request.count ?? 10));
  const lines = [`Brand: ${request.brand}`];
  if (request.notes?.trim()) lines.push(`About the brand: ${request.notes.trim().slice(0, 1200)}`);
  if (request.direction?.trim()) lines.push(`Theme / vibe: ${request.direction.trim().slice(0, 800)}`);
  lines.push(`2-beat Hook -> Payoff mode: ${request.twoBeat ? 'ON (include a short scroll-stopping hook + payoff quote)' : 'OFF (single punchy quote, empty hook)'}.`);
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
