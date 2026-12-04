import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import InspirationalsPanel from './InspirationalsPanel';
import type { Workspace } from './model';
import * as writer from './assistant/inspirationalWriter';
import * as files from './videoFileService';
import * as overlays from './textOverlays';

vi.mock('./assistant/inspirationalWriter', () => ({ generateInspirationalPhrases: vi.fn() }));
vi.mock('./videoFileService', async (actual) => ({
  ...(await actual<typeof import('./videoFileService')>()),
  chooseVideoFiles: vi.fn(),
  chooseAudioFiles: vi.fn(),
  openVideoFile: vi.fn(async () => {}),
  videoPreviewUrl: vi.fn(async (path: string) => `http://asset.localhost/${encodeURIComponent(path)}`),
  audioPreviewUrl: vi.fn(async (path: string) => `http://asset.localhost/${encodeURIComponent(path)}`),
  saveEditedVideo: vi.fn(async (_bytes: Uint8Array, meta: { title: string }) => `C:\\Videos\\SocialSpace\\Bunny\\Inspirationals\\${meta.title}.mp4`),
}));
vi.mock('./textOverlays', async (actual) => ({
  ...(await actual<typeof import('./textOverlays')>()),
  probeVideoDuration: vi.fn(async () => 8),
  renderVideo: vi.fn(async () => ({ bytes: new Uint8Array([1, 2, 3]), ext: 'mp4' })),
}));
const resultsMock = vi.hoisted(() => ({ posts: {} as Record<string, { views: number; likes: number; comments: number; shares: number; at: number }> }));
vi.mock('./useResults', () => ({ useResults: () => ({ posts: resultsMock.posts, socials: {}, history: [], comments: [], open: [], refresh: vi.fn() }) }));

afterEach(() => cleanup());
beforeEach(() => { vi.clearAllMocks(); resultsMock.posts = {}; });

const brand = { id: 'b1', name: 'Bunny Whispers', notes: 'Kind quotes' };
const baseWorkspace = (): Workspace => ({
  businessName: 'SoftWings',
  brands: [brand],
  accounts: [],
  channels: [],
  categories: [{ id: 'c1', brandId: 'b1', name: 'Inspirationals' }],
  videos: [],
});

function Harness({ initial }: { initial: Workspace }) {
  const [ws, setWs] = useState(initial);
  return <InspirationalsPanel workspace={ws} brand={brand} loaded busy={false} onSave={async (next) => { setWs(next); return true; }}/>;
}

describe('InspirationalsPanel', () => {
  it('generates phrases with Grok, adds/edits manually, picks clips/music, and batch renders into the queue', async () => {
    vi.mocked(writer.generateInspirationalPhrases).mockResolvedValueOnce([
      { hook: 'Pause here', text: 'Quiet progress still counts.', tag: 'calm', caption: 'Take a breath.', hashtags: ['calm'] },
      { hook: 'Reminder', text: 'You do not have to rush healing.', tag: 'kindness', caption: 'Be gentle.', hashtags: ['kindness'] },
    ]);
    vi.mocked(files.chooseVideoFiles).mockResolvedValueOnce(['C:\\clips\\snow1.mp4', 'C:\\clips\\snow2.mp4']);
    vi.mocked(files.chooseAudioFiles).mockResolvedValueOnce(['C:\\music\\lofi1.mp3']);

    const user = userEvent.setup();
    render(<Harness initial={baseWorkspace()}/>);

    await user.click(screen.getByRole('button', { name: /Generate 10 phrases/i }));
    expect(await screen.findByText('Quiet progress still counts.')).toBeInTheDocument();
    expect(screen.getByText('You do not have to rush healing.')).toBeInTheDocument();

    // Add a base clip pool and rotating music track.
    await user.click(screen.getByRole('button', { name: /Add videos/i }));
    expect(await screen.findByRole('button', { name: 'snow1.mp4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'snow2.mp4' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add tracks/i }));
    expect(await screen.findByText('lofi1.mp3')).toBeInTheDocument();

    // Select both unused quotes and batch render & queue them.
    await user.click(screen.getByRole('button', { name: /Select 7 unused/i }));
    await user.click(screen.getByRole('button', { name: /Batch render & queue \(2\)/i }));

    expect(await screen.findByText(/Rendered and queued 2 inspirational videos/i)).toBeInTheDocument();
    expect(overlays.renderVideo).toHaveBeenCalledTimes(2);
    // Clip rotation: first render uses snow1.mp4, second rotates to snow2.mp4, both pass music + variation.
    const calls = vi.mocked(overlays.renderVideo).mock.calls;
    expect(calls[0][0]).toContain('snow1.mp4');
    expect(calls[1][0]).toContain('snow2.mp4');
    expect(calls[0][4]?.audioSrc).toContain('lofi1.mp3');
    expect(calls[0][4]?.variation?.zoom).toBeGreaterThan(1);
  });

  it('unlocks "More like my top 1" when a posted quote has views in Results', async () => {
    vi.mocked(writer.generateInspirationalPhrases).mockResolvedValueOnce([
      { text: 'Kindness grows where you water it.', tag: 'kindness' },
    ]);
    resultsMock.posts = { 'ayr-1': { views: 8500, likes: 420, comments: 10, shares: 25, at: 1000 } };
    const initial: Workspace = {
      ...baseWorkspace(),
      inspirationals: [{
        brandId: 'b1', direction: 'kindness', baseClips: ['C:\\clips\\snow1.mp4'], audioTracks: [], audioVolume: 0.35,
        style: { position: 'middle', size: 'medium', style: 'outline', animation: 'fade', font: 'sans', color: 'white', autoVary: true, twoBeat: true, showSafeZone: true },
        phrases: [{ id: 'p1', text: 'Softness is a quiet superpower.', videoId: 'v1', createdAt: 1 }],
      }],
      videos: [{
        id: 'v1', brandId: 'b1', categoryId: 'c1', title: 'Softness', mediaSource: 'C:\\out\\v1.mp4', caption: 'Softness',
        posted: ['tiktok'], createdAt: 1, inspirationalId: 'p1',
        scheduled: { tiktok: { id: 'ayr-1', at: 1000, state: 'posted' } },
      }],
    };
    const user = userEvent.setup();
    render(<Harness initial={initial}/>);
    expect(screen.getAllByText(/8\.5K views/).length).toBeGreaterThan(0);
    // Already-rendered phrase offers Watch instead of a duplicate Queue button.
    await user.click(screen.getByRole('button', { name: /Watch/i }));
    expect(files.openVideoFile).toHaveBeenCalledWith('C:\\out\\v1.mp4');
    // Switching pacing to Mix passes pacing: 'mix' into Grok generation.
    await user.click(screen.getByRole('button', { name: 'Mix' }));
    const topBtn = screen.getByRole('button', { name: /More like my top 1/i });
    expect(topBtn).toBeEnabled();
    await user.click(topBtn);
    expect(writer.generateInspirationalPhrases).toHaveBeenCalledWith(expect.objectContaining({
      pacing: 'mix',
      topPerformers: [expect.objectContaining({ views: 8500 })],
    }));
    expect(await screen.findByText('Kindness grows where you water it.')).toBeInTheDocument();

    // Edit the newly added phrase inline.
    const list = screen.getByRole('list', { name: 'Saved phrases' });
    await user.click(within(list).getByRole('button', { name: /Edit "Kindness grows where you water it\."/i }));
    const quoteBox = screen.getByLabelText('Quote');
    await user.clear(quoteBox);
    await user.type(quoteBox, 'Gentle roots grow the deepest.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Gentle roots grow the deepest.')).toBeInTheDocument();
  });

  it('lets you pick a video per inspirational, submit to queue with it, and click a posted quote to inspect its video', async () => {
    const initial: Workspace = {
      ...baseWorkspace(),
      inspirationals: [{
        brandId: 'b1',
        direction: 'calm',
        baseClips: ['C:\\clips\\snow.mp4', 'C:\\clips\\twilight.mp4'],
        audioTracks: [],
        audioVolume: 0.35,
        style: { position: 'top', size: 'medium', style: 'outline', animation: 'fade', font: 'sans', color: 'white', autoVary: true, twoBeat: true, pacing: 'two-beat', showSafeZone: true },
        phrases: [
          { id: 'p-posted', hook: 'Day one', text: 'Quiet work still counts.', videoId: 'v-posted', createdAt: 1 },
          { id: 'p-unused', hook: 'Pause', text: 'Small steps add up.', createdAt: 2 },
        ],
      }],
      videos: [
        {
          id: 'v-base-1', brandId: 'b1', categoryId: 'c1', title: 'Snowy Bunny', mediaSource: 'C:\\clips\\snow.mp4', caption: '', posted: [], createdAt: 0,
        },
        {
          id: 'v-base-2', brandId: 'b1', categoryId: 'c1', title: 'Twilight Fireflies', mediaSource: 'C:\\clips\\twilight.mp4', caption: '', posted: [], createdAt: 0,
        },
        {
          id: 'v-posted', brandId: 'b1', categoryId: 'c1', title: 'Quiet work still counts.', mediaSource: 'C:\\out\\posted1.mp4', caption: '',
          posted: ['instagram', 'youtube'], createdAt: 1, inspirationalId: 'p-posted', baseClip: 'C:\\clips\\snow.mp4',
        },
      ],
    };

    const user = userEvent.setup();
    render(<Harness initial={initial}/>);

    // Clicking/opening on the posted inspirational shows the actual posted video and which base clip it used.
    const postedCard = await screen.findByLabelText('Posted video details');
    expect(within(postedCard).getByText('Posted video')).toBeInTheDocument();
    expect(within(postedCard).getByText('Snowy Bunny')).toBeInTheDocument();
    expect(within(postedCard).getByText('Instagram')).toBeInTheDocument();
    expect(within(postedCard).getByText('YouTube')).toBeInTheDocument();
    const player = await within(postedCard).findByLabelText('Posted video for "Quiet work still counts."');
    expect(player).toHaveAttribute('src', expect.stringContaining('posted1.mp4'));

    // Click the unused inspirational, pick Twilight Fireflies specifically for it, and submit to queue.
    await user.click(screen.getByText('Small steps add up.'));
    const picker = await screen.findByLabelText('Video for this inspirational');
    await user.selectOptions(picker, 'C:\\clips\\twilight.mp4');
    await user.click(screen.getByRole('button', { name: /^Submit to queue$/i }));

    expect(await screen.findByText(/Rendered and queued 1 inspirational video/i)).toBeInTheDocument();
    expect(overlays.renderVideo).toHaveBeenCalledOnce();
    expect(vi.mocked(overlays.renderVideo).mock.calls[0][0]).toContain('twilight.mp4');

    // After queueing, the right panel shows the queued video and which clip it was paired with.
    const queuedCard = await screen.findByLabelText('Posted video details');
    expect(within(queuedCard).getByText('Queued video')).toBeInTheDocument();
    expect(within(queuedCard).getByText('Twilight Fireflies')).toBeInTheDocument();
  });
});
