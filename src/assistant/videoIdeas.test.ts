import { describe, expect, it } from 'vitest';
import { formatCategoryLabel, isInspirationalCategory, readVideoIdeas, videoIdeaMessages, type VideoIdeaRequest } from './videoIdeas';

const request: VideoIdeaRequest = { brand: 'Soft Wings', notes: 'calm rabbit videos', category: 'Rabbits', durations: [5, 8, 10, 15], count: 1 };
const idea = { title: 'A tiny garden', description: 'Two clips show the garden growing.', scenes: [{ prompt: 'A rabbit plants a seed in morning light.', seconds: 8 }, { prompt: 'A rabbit watches a flower bloom.', seconds: 10 }] };

describe('video prompt suggestions', () => {
  it('includes the brand, category and available lengths in the request', () => {
    expect(videoIdeaMessages(request)[1].content).toContain('calm rabbit videos');
    expect(videoIdeaMessages(request)[1].content).toContain('5, 8, 10, 15');
    expect(videoIdeaMessages(request)[1].content).toContain('Primary category (MANDATORY focus): Rabbits');
  });

  it('splits CamelCase categories and tailors inspirational categories with existing videos and quotes', () => {
    expect(formatCategoryLabel('InspirationalBunny')).toBe('InspirationalBunny (Inspirational Bunny)');
    expect(formatCategoryLabel('FluffyBunny')).toBe('FluffyBunny (Fluffy Bunny)');
    expect(isInspirationalCategory('InspirationalBunny')).toBe(true);
    expect(isInspirationalCategory('Quotes', 'c1', 'c1')).toBe(true);
    expect(isInspirationalCategory('FluffyBunny', 'c2', 'c1')).toBe(false);

    const messages = videoIdeaMessages({
      brand: 'softwings25',
      notes: '',
      category: 'InspirationalBunny',
      durations: [5, 8, 10, 15],
      count: 1,
      singleScene: true,
      inspirational: true,
      inspirationalDirection: 'Warm quiet growth',
      sampleQuotes: ['The quiet days count too — Not every chapter needs an audience.'],
      existingVideos: [{ title: 'Snow bunny', prompt: 'A white bunny hops in snow' }],
    });
    expect(messages[0].content).toContain('Inspirational quote-overlay background reels');
    expect(messages[0].content).toContain('upper third');
    expect(messages[1].content).toContain('InspirationalBunny (Inspirational Bunny)');
    expect(messages[1].content).toContain('Snow bunny');
    expect(messages[1].content).toContain('The quiet days count too');
    expect(messages[1].content).toContain('Prefer 8 seconds');
    expect(messages[1].content).toContain('Return exactly 1 self-contained scene');
  });

  it('returns complete separate scene prompts and their supported durations', () => {
    expect(readVideoIdeas(JSON.stringify({ ideas: [idea] }), request)).toEqual([idea]);
    expect(() => readVideoIdeas(JSON.stringify({ ideas: [{ ...idea, scenes: [{ prompt: 'a', seconds: 60 }] }] }), request)).toThrow('unsupported clip length');
    expect(() => readVideoIdeas(JSON.stringify({ ideas: [idea] }), { ...request, exclude: [idea.title] })).toThrow('incomplete idea');
  });
});
