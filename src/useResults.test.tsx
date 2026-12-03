import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from './model';
import { ResultsProvider, useResults } from './useResults';
import * as ayrshareService from './ayrshareService';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));

vi.mock('./useAyrshare', () => ({
  useAyrshare: () => ({
    status: { connected: true, working: true, xKeys: true, account: 'test@example.com', detail: null },
    brands: {
      b1: {
        socials: {
          hasProfile: true,
          linked: [
            { platform: 'instagram', name: 'softwings25', refresh: false },
            { platform: 'x', name: 'softwings25', refresh: false },
          ],
        },
      },
    },
  }),
}));

vi.mock('./ayrshareService', () => ({
  socialAnalytics: vi.fn(),
  postAnalytics: vi.fn(),
  postComments: vi.fn(),
  replyToComment: vi.fn(),
}));

const now = Date.now();
const workspace: Workspace = {
  businessName: 'SoftWings LLC',
  brands: [{ id: 'b1', name: 'softwings25', notes: '' }],
  accounts: [],
  channels: [],
  categories: [{ id: 'c1', brandId: 'b1', name: 'Clips' }],
  videos: [
    {
      id: 'v1',
      brandId: 'b1',
      categoryId: 'c1',
      title: 'Clip 1',
      mediaSource: 'C:\\clip.mp4',
      caption: '',
      posted: ['instagram', 'x'],
      postedAt: { instagram: now - 60_000, x: now - 60_000 },
      scheduled: {
        instagram: { id: 'ig-post-1', at: now - 60_000, state: 'posted' },
        x: { id: 'x-post-1', at: now - 60_000, state: 'posted' },
      },
      createdAt: now - 120_000,
    },
  ],
};

function Probe() {
  const results = useResults();
  return <div>
    <span data-testid="x-followers">{results.followers.b1?.x ?? 'none'}</span>
    <span data-testid="ig-followers">{results.followers.b1?.instagram ?? 'none'}</span>
    <span data-testid="comment-count">{results.comments.length}</span>
    <button type="button" onClick={() => void results.refresh()}>Manual refresh</button>
    <button type="button" onClick={() => void results.refresh({ includeX: false })}>Background poll</button>
  </div>;
}

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.mocked(ayrshareService.socialAnalytics).mockImplementation(async (_brandId, platforms) => ({
    ...(platforms.includes('instagram') ? { instagram: { analytics: { followersCount: 42 } } } : {}),
    ...(platforms.includes('x') ? { twitter: { analytics: { followersCount: 19 } } } : {}),
  }));
  vi.mocked(ayrshareService.postAnalytics).mockResolvedValue({
    instagram: { analytics: { viewsCount: 100 } },
    twitter: { analytics: { publicMetrics: { impressionCount: 55 } } },
  });
  vi.mocked(ayrshareService.postComments).mockImplementation(async (_brandId, postId) => (
    postId === 'x-post-1'
      ? { twitter: [{ commentId: 'xc1', comment: 'Nice X video', userName: 'alice', created: now }] }
      : { instagram: [{ commentId: 'ic1', comment: 'Nice IG reel', userName: 'bob', created: now }] }
  ));
});

afterEach(cleanup);

describe('ResultsProvider X credit protection', () => {
  it('skips X during automatic background polling and reads X only on manual refresh without wiping X cache afterwards', async () => {
    const user = userEvent.setup();
    render(<ResultsProvider workspace={workspace}><Probe/></ResultsProvider>);

    // Automatic mount poll runs with includeX: false.
    await waitFor(() => expect(screen.getByTestId('ig-followers')).toHaveTextContent('42'));
    expect(screen.getByTestId('x-followers')).toHaveTextContent('none');
    expect(ayrshareService.socialAnalytics).toHaveBeenCalledWith('b1', ['instagram']);
    expect(ayrshareService.postAnalytics).toHaveBeenCalledWith('b1', 'ig-post-1');
    expect(ayrshareService.postAnalytics).not.toHaveBeenCalledWith('b1', 'x-post-1');
    expect(ayrshareService.postComments).toHaveBeenCalledWith('b1', 'ig-post-1');
    expect(ayrshareService.postComments).not.toHaveBeenCalledWith('b1', 'x-post-1');
    expect(screen.getByTestId('comment-count')).toHaveTextContent('1');

    // Manual refresh includes X on demand.
    await user.click(screen.getByRole('button', { name: 'Manual refresh' }));
    await waitFor(() => expect(screen.getByTestId('x-followers')).toHaveTextContent('19'));
    expect(ayrshareService.socialAnalytics).toHaveBeenLastCalledWith('b1', ['instagram', 'x']);
    expect(ayrshareService.postAnalytics).toHaveBeenCalledWith('b1', 'x-post-1');
    expect(ayrshareService.postComments).toHaveBeenCalledWith('b1', 'x-post-1');
    expect(screen.getByTestId('comment-count')).toHaveTextContent('2');

    // A later background poll skips X again and keeps previously cached X followers and comments.
    vi.mocked(ayrshareService.postAnalytics).mockClear();
    vi.mocked(ayrshareService.postComments).mockClear();
    await user.click(screen.getByRole('button', { name: 'Background poll' }));
    await waitFor(() => expect(ayrshareService.postAnalytics).toHaveBeenCalledWith('b1', 'ig-post-1'));
    expect(ayrshareService.postAnalytics).not.toHaveBeenCalledWith('b1', 'x-post-1');
    expect(ayrshareService.postComments).not.toHaveBeenCalledWith('b1', 'x-post-1');
    expect(screen.getByTestId('x-followers')).toHaveTextContent('19');
    expect(screen.getByTestId('comment-count')).toHaveTextContent('2');
  });
});
