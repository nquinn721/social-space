import { describe, expect, it } from 'vitest';
import { postsToMake } from './BrandCard';
import type { SocialStatus } from './brandStatus';
import type { Workspace } from './model';

describe('posts remaining on a brand card', () => {
  it('counts posts still to make across linked socials, and ignores unlinked ones', () => {
    const workspace: Workspace = {
      businessName: '', brands: [{ id: 'b', name: 'Bunny', notes: '' }], accounts: [], channels: [],
      videos: [
        { id: 'v', brandId: 'b', categoryId: 'c', title: 'Hop', mediaSource: 'video.mp4', caption: '', posted: ['facebook'], createdAt: 1 },
        { id: 'w', brandId: 'b', categoryId: 'c', title: 'Skip', mediaSource: 'video2.mp4', caption: '', posted: [], createdAt: 2, scheduled: { instagram: { id: 'p', at: 5, state: 'scheduled' } } },
      ],
    };
    const statuses: SocialStatus[] = [
      { platform: 'instagram', kind: 'ready', tone: 'ok', label: 'Ready', detail: '', canPost: true },
      { platform: 'tiktok', kind: 'not-linked', tone: 'muted', label: 'Not linked', detail: '', canPost: false },
      { platform: 'facebook', kind: 'ready', tone: 'ok', label: 'Ready', detail: '', canPost: true },
      { platform: 'x', kind: 'no-x-keys', tone: 'todo', label: 'Needs X app keys', detail: '', canPost: false },
    ];
    // v: instagram + x to make; w: facebook + x to make, instagram scheduled. tiktok is unlinked so not counted.
    expect(postsToMake(workspace, 'b', statuses)).toEqual({ total: 4, now: 2, scheduled: 1 });
  });
});
