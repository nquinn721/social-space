import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateInspirationalPhrases, phraseMessages, readGeneratedPhrases } from './inspirationalWriter';
import * as grokClient from './grokClient';

vi.mock('./grokClient', async (actual) => ({
  ...(await actual<typeof import('./grokClient')>()),
  chat: vi.fn(),
  loadSettings: vi.fn(() => ({ model: 'grok-4.3' })),
}));

beforeEach(() => { vi.clearAllMocks(); });

describe('inspirational phrase writer', () => {
  it('builds prompts with brand context, 2-beat mode, avoid list and top performers', () => {
    const messages = phraseMessages({
      brand: 'Bunny Whispers',
      direction: 'gentle kindness',
      count: 10,
      twoBeat: true,
      avoid: ['Be kind to yourself.'],
      topPerformers: [{ phrase: { id: 'p1', hook: 'Pause here', text: 'Softness is strength.', createdAt: 1 }, views: 12000, likes: 900 }],
    });
    expect(messages[1].content).toContain('Bunny Whispers');
    expect(messages[1].content).toContain('gentle kindness');
    expect(messages[1].content).toContain('12000 views');
    expect(messages[1].content).toContain('Be kind to yourself.');
    expect(phraseMessages({ brand: 'Bunny', pacing: 'mix' })[1].content).toContain('mix');
    expect(phraseMessages({ brand: 'Bunny', pacing: 'single' })[1].content).toContain('single');
  });

  it('parses and cleans Grok JSON replies and strips hashtags or surrounding quotes', () => {
    const parsed = readGeneratedPhrases('Here you go:\n{"phrases":[{"hook":"\\"Stop scrolling\\"","text":"\\"Small quiet steps still count #kindness\\"","tag":"Calm!","caption":"Save this for later.","hashtags":["#calm","bunny"]}]}');
    expect(parsed).toEqual([{
      hook: 'Stop scrolling',
      text: 'Small quiet steps still count',
      tag: 'calm',
      caption: 'Save this for later.',
      hashtags: ['calm', 'bunny'],
    }]);
    expect(readGeneratedPhrases('not json')).toBeNull();
  });

  it('retries once when the first reply is malformed JSON', async () => {
    vi.mocked(grokClient.chat)
      .mockResolvedValueOnce({ role: 'assistant', content: 'Sorry, here are some quotes without JSON' })
      .mockResolvedValueOnce({ role: 'assistant', content: '{"phrases":[{"text":"Peace begins with one slow breath.","tag":"peace"}]}' });
    const phrases = await generateInspirationalPhrases({ brand: 'Bunny Whispers', count: 1 });
    expect(grokClient.chat).toHaveBeenCalledTimes(2);
    expect(phrases).toEqual([{ text: 'Peace begins with one slow breath.', tag: 'peace' }]);
  });
});
