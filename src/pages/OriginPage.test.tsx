import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../model';
import OriginPage, { findOriginVideo } from './OriginPage';

afterEach(cleanup);

function sampleWorkspace(): Workspace {
  return {
    businessName: 'SoftWings LLC',
    brands: [{ id: 'b1', name: 'softwings25', notes: '' }],
    accounts: [],
    channels: [],
    categories: [
      { id: 'c1', brandId: 'b1', name: 'FluffyBunny' },
      { id: 'c2', brandId: 'b1', name: 'InspirationalBunny' },
    ],
    inspirationals: [{
      brandId: 'b1',
      direction: 'Quiet growth',
      categoryId: 'c2',
      baseClips: [],
      audioTracks: [],
      audioVolume: 0.35,
      style: { position: 'top', size: 'medium', style: 'outline', animation: 'fade', font: 'sans', color: 'white', autoVary: true, twoBeat: true, pacing: 'two-beat', showSafeZone: true },
      phrases: [
        {
          id: 'p1',
          hook: 'The quiet days count too',
          text: 'Not every chapter needs an audience.',
          caption: 'The work no one claps for still changes you.',
          hashtags: ['#quietgrowth', '#patience'],
          videoId: 'v-insp',
          createdAt: new Date(2026, 11, 3, 9, 0).getTime(),
        },
      ],
    }],
    videos: [
      {
        id: 'v-regular',
        brandId: 'b1',
        categoryId: 'c1',
        title: 'Snow bunny',
        mediaSource: 'C:\\bunny.mp4',
        caption: 'Cute bunny',
        posted: ['instagram', 'tiktok', 'youtube'],
        createdAt: new Date(2026, 11, 2, 10, 0).getTime(),
      },
      {
        id: 'v-insp',
        brandId: 'b1',
        categoryId: 'c2',
        title: 'Not every chapter needs an audience.',
        mediaSource: 'C:\\first-insp.mp4',
        caption: 'The work no one claps for still changes you.',
        posted: [],
        inspirationalId: 'p1',
        details: { hashtags: ['#quietgrowth', '#patience'], youtubeTitle: '', madeWithAi: true, shareToFeed: true, madeForKids: false },
        scheduled: {
          instagram: { id: 's1', at: new Date(2026, 11, 3, 13, 0).getTime(), state: 'scheduled' },
          tiktok: { id: 's2', at: new Date(2026, 11, 3, 13, 0).getTime(), state: 'scheduled' },
        },
        createdAt: new Date(2026, 11, 3, 9, 2).getTime(),
      },
    ],
  };
}

describe('OriginPage', () => {
  it('prefers the earliest inspirational video by default, or an explicitly pinned video', () => {
    const ws = sampleWorkspace();
    expect(findOriginVideo(ws)?.id).toBe('v-insp');
    expect(findOriginVideo({ ...ws, origin: { videoId: 'v-regular' } })?.id).toBe('v-regular');
  });

  it('displays the Day One inspirational video story, platforms, and milestone counts', () => {
    const ws = sampleWorkspace();
    render(<OriginPage workspace={ws} loaded={true} busy={false} onSave={vi.fn()} onOpenBrand={vi.fn()}/>);

    expect(screen.getByRole('heading', { name: 'How we started' })).toBeInTheDocument();
    expect(screen.getByText('SoftWings LLC · Day one')).toBeInTheDocument();
    expect(screen.getByText('softwings25 · InspirationalBunny')).toBeInTheDocument();
    expect(screen.getAllByText('The quiet days count too').length).toBeGreaterThan(0);
    expect(screen.getByText('“Not every chapter needs an audience.”')).toBeInTheDocument();
    expect(screen.getByText('#quietgrowth')).toBeInTheDocument();
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('TikTok')).toBeInTheDocument();
    expect(screen.getByText('1 inspirational · 1 quotes saved')).toBeInTheDocument();
    expect(screen.getByText('2 more scheduled ahead')).toBeInTheDocument();
  });

  it('lets the founder edit and save the origin story note and pinned video', async () => {
    const ws = sampleWorkspace();
    const onSave = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<OriginPage workspace={ws} loaded={true} busy={false} onSave={onSave} onOpenBrand={vi.fn()}/>);

    await user.click(screen.getByRole('button', { name: 'Edit story' }));
    const noteField = screen.getByLabelText('Why we started (your personal reminder)');
    await user.clear(noteField);
    await user.type(noteField, 'Our very first inspirational post that kicked off SoftWings.');
    await user.click(screen.getByRole('button', { name: 'Save story' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const [savedWorkspace, message] = onSave.mock.calls[0];
    expect(message).toBe('Origin story saved.');
    expect(savedWorkspace.origin).toMatchObject({
      startedAt: '2026-12-03',
      note: 'Our very first inspirational post that kicked off SoftWings.',
    });
  });

  it('renders cleanly when no videos exist yet', () => {
    const empty: Workspace = { businessName: 'New Co', brands: [], accounts: [], channels: [] };
    render(<OriginPage workspace={empty} loaded={true} busy={false} onSave={vi.fn()} onOpenBrand={vi.fn()}/>);

    expect(screen.getByText(/Your very first inspirational video will show up right here/i)).toBeInTheDocument();
  });
});
