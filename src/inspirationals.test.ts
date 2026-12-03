import { describe, expect, it } from 'vitest';
import type { InspirationalPhrase, Workspace } from './model';
import {
  brandInspirationals, buildInspirationalVideo, DEFAULT_INSPIRATIONAL_STYLE, ensureInspirationalCategory,
  fileLabel, mergePhrases, overlaysForPhrase, phraseKey, phraseStatus, pickClipFromPool, pickTrackFromPool,
  splitSentences, topPerformingPhrases, withBrandInspirationals,
} from './inspirationals';

const baseWorkspace = (): Workspace => ({
  businessName: 'SoftWings',
  brands: [{ id: 'b1', name: 'Bunny Whispers', notes: 'Kind quotes' }],
  accounts: [],
  channels: [],
  categories: [{ id: 'c1', brandId: 'b1', name: 'FluffyBunny' }],
  videos: [],
});

describe('inspirationals helpers', () => {
  it('deduplicates phrases ignoring case and punctuation', () => {
    expect(phraseKey('Breathe slowly, friend!')).toBe('breathe slowly friend');
    const first = mergePhrases([], [{ text: 'Breathe slowly, friend!', hook: 'Pause for a second', tag: 'calm' }], 100);
    expect(first.added).toBe(1);
    const second = mergePhrases(first.phrases, [
      { text: 'breathe slowly friend' },
      { text: 'Small steps still move mountains.', tag: 'resilience' },
    ], 200);
    expect(second.added).toBe(1);
    expect(second.phrases).toHaveLength(2);
    expect(second.phrases[0].text).toBe('Small steps still move mountains.');
  });

  it('builds word-weighted beats with breath gaps, splits multi-sentence blocks cleanly, and supports mix & 1-beat', () => {
    const phrase = { hook: 'Read this if today felt heavy', text: 'You survived every hard day so far.' };
    const two = overlaysForPhrase(phrase, { ...DEFAULT_INSPIRATIONAL_STYLE, twoBeat: true, font: 'serif', color: 'gold' }, 8);
    expect(two).toHaveLength(2);
    expect(two[0]).toMatchObject({ text: phrase.hook, start: 0, font: 'serif', color: 'gold' });
    expect(two[1]).toMatchObject({ text: phrase.text, font: 'serif', color: 'gold' });
    expect(two[1].start).toBeGreaterThan(two[0].end); // clean breath gap between beats

    // On a short clip (< 9s), an older quote with hook + 2 sentences drops the redundant hook and keeps 1 sentence per beat.
    expect(splitSentences('Not every chapter needs an audience. Some growth only happens in private.')).toEqual([
      'Not every chapter needs an audience.',
      'Some growth only happens in private.',
    ]);
    const splitTwo = overlaysForPhrase(
      { hook: 'The quiet days count too', text: 'Not every chapter needs an audience. Some growth only happens in private.' },
      { ...DEFAULT_INSPIRATIONAL_STYLE, twoBeat: true },
      6.5,
    );
    expect(splitTwo.map((beat) => beat.text)).toEqual([
      'Not every chapter needs an audience.',
      'Some growth only happens in private.',
    ]);

    // Mix support: a 1-sentence quote without a hook stays 1 beat even when twoBeat is enabled.
    const mixedSingle = overlaysForPhrase({ text: 'Peace begins with one slow breath.' }, { ...DEFAULT_INSPIRATIONAL_STYLE, twoBeat: true }, 7);
    expect(mixedSingle).toHaveLength(1);
    expect(mixedSingle[0]).toMatchObject({ start: 0, text: 'Peace begins with one slow breath.' });

    const single = overlaysForPhrase(phrase, { ...DEFAULT_INSPIRATIONAL_STYLE, twoBeat: false }, 8);
    expect(single).toHaveLength(1);
    expect(single[0].text).toBe(phrase.text);
  });

  it('rotates through base clip and music pools without repeating back-to-back', () => {
    const clips = ['C:\\clips\\a.mp4', 'C:\\clips\\b.mp4', 'C:\\clips\\c.mp4'];
    expect(pickClipFromPool([], undefined)).toBeNull();
    expect(pickClipFromPool([clips[0]], clips[0])).toBe(clips[0]);
    expect(pickClipFromPool(clips, clips[0])).toBe(clips[1]);
    expect(pickClipFromPool(clips, clips[2])).toBe(clips[0]);
    expect(pickTrackFromPool(['C:\\music\\1.mp3', 'C:\\music\\2.mp3'], 0)).toBe('C:\\music\\1.mp3');
    expect(pickTrackFromPool(['C:\\music\\1.mp3', 'C:\\music\\2.mp3'], 1)).toBe('C:\\music\\2.mp3');
    expect(pickTrackFromPool(['C:\\music\\1.mp3', 'C:\\music\\2.mp3'], 2)).toBe('C:\\music\\1.mp3');
    expect(fileLabel('C:\\Videos\\SocialSpace\\clip.mp4')).toBe('clip.mp4');
  });

  it('reuses an existing Inspirational category or creates one, and tracks phrase status + top performers', () => {
    const ws = baseWorkspace();
    const ensured = ensureInspirationalCategory(ws, 'b1');
    expect(ensured.category.name).toBe('Inspirationals');
    expect(ensured.workspace.categories).toHaveLength(2);
    const reused = ensureInspirationalCategory({ ...ws, categories: [{ id: 'ci', brandId: 'b1', name: 'InspirationalBunny' }] }, 'b1');
    expect(reused.category.id).toBe('ci');

    const p1: InspirationalPhrase = { id: 'p1', text: 'Kindness echoes.', createdAt: 1 };
    const p2: InspirationalPhrase = { id: 'p2', text: 'Rest is productive.', createdAt: 2 };
    const v1 = buildInspirationalVideo({
      brandId: 'b1', categoryId: ensured.category.id, phrase: p1, renderedPath: 'C:\\out\\v1.mp4',
      baseClip: 'C:\\clips\\a.mp4', overlays: [], direction: 'calm', createdAt: 10,
    });
    const v2 = buildInspirationalVideo({
      brandId: 'b1', categoryId: ensured.category.id, phrase: p2, renderedPath: 'C:\\out\\v2.mp4',
      baseClip: 'C:\\clips\\b.mp4', overlays: [], direction: 'calm', createdAt: 20,
    });
    v1.posted = ['tiktok'];
    v1.scheduled = { tiktok: { id: 'post-1', at: 1000, state: 'posted' } };
    v2.posted = ['tiktok'];
    v2.scheduled = { tiktok: { id: 'post-2', at: 2000, state: 'posted' } };

    const withBank = withBrandInspirationals(
      { ...ensured.workspace, videos: [v1, v2] },
      { ...brandInspirationals(ensured.workspace, 'b1'), phrases: [{ ...p1, videoId: v1.id }, { ...p2, videoId: v2.id }] },
    );
    const results = {
      'post-1': { views: 400, likes: 30, comments: 2, shares: 1, at: 1000 },
      'post-2': { views: 9200, likes: 710, comments: 14, shares: 88, at: 2000 },
    };
    expect(phraseStatus({ ...p2, videoId: v2.id }, withBank, results)).toMatchObject({ state: 'posted', metrics: { views: 9200, likes: 710 }, hasMetrics: true });
    const top = topPerformingPhrases(withBank, 'b1', results, 5);
    expect(top.map((item) => item.phrase.id)).toEqual(['p2', 'p1']);
  });
});
