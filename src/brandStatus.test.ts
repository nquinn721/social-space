import { describe, expect, it } from 'vitest';
import { brandStatuses, brandSummary, chipLabel, linkedStatuses, needsAttention, progressLabel, socialStatus, videoProgress, type StatusInputs } from './brandStatus';
import type { Account, Workspace } from './model';

const account = (id: string, platform: Account['platform'], extra: Partial<Account> = {}): Account => ({ id, platform, label: 'Bunny', handle: 'bunny', status: 'active', notes: '', brandId: 'b', signupEmail: 'softwings25+bunny@gmail.com', ...extra });
const base = (accounts: Account[] = []): Workspace => ({ businessName: '', brands: [{ id: 'b', name: 'Bunny', notes: '' }], accounts, channels: [] });
const connected = (linked: StatusInputs['socials'] = { hasProfile: true, linked: [] }, xKeys = true): StatusInputs => ({ ayrshare: { connected: true, xKeys }, socials: linked });

describe('brand status', () => {
  it('reads status strictly from Ayrshare even without local accounts or with the main Gmail saved', () => {
    const ws = base([account('i', 'instagram', { signupEmail: 'softwings25@gmail.com', status: 'planned' })]);
    const linked = { hasProfile: true, linked: [{ platform: 'instagram' as const, name: 'softwings25', refresh: false }, { platform: 'tiktok' as const, name: 'softwings', refresh: false }] };
    expect(socialStatus(ws, 'b', 'instagram', connected(linked))).toMatchObject({ kind: 'ready', canPost: true, linkedAs: 'softwings25' });
    expect(socialStatus(ws, 'b', 'tiktok', connected(linked))).toMatchObject({ kind: 'ready', canPost: true, linkedAs: 'softwings' });
    // Unlinked socials stay muted and do not trigger attention badges.
    const xStatus = socialStatus(ws, 'b', 'x', connected(linked));
    expect(xStatus).toMatchObject({ kind: 'not-linked', tone: 'muted', canPost: false });
    expect(needsAttention(xStatus)).toBe(false);
  });

  it('walks through what Ayrshare needs: the key, the brand profile, then each linked social', () => {
    const ws = base();
    expect(socialStatus(ws, 'b', 'instagram')).toMatchObject({ kind: 'checking', canPost: false });
    expect(socialStatus(ws, 'b', 'instagram', { ayrshare: { connected: false, xKeys: false } })).toMatchObject({ kind: 'no-ayrshare', action: { kind: 'connect-ayrshare' } });
    expect(socialStatus(ws, 'b', 'instagram', { ayrshare: { connected: true, xKeys: false } })).toMatchObject({ kind: 'checking', tone: 'checking' });
    expect(socialStatus(ws, 'b', 'instagram', connected(null))).toMatchObject({ kind: 'checking', tone: 'problem' });
    expect(socialStatus(ws, 'b', 'instagram', connected({ hasProfile: false, linked: [] }))).toMatchObject({ kind: 'no-brand-profile', action: { kind: 'setup-posting' } });
    expect(socialStatus(ws, 'b', 'instagram', connected())).toMatchObject({ kind: 'not-linked', tone: 'muted', canPost: false });
    const ready = socialStatus(ws, 'b', 'instagram', connected({ hasProfile: true, linked: [{ platform: 'instagram', name: 'bunny', refresh: false }] }));
    expect(ready).toMatchObject({ kind: 'ready', canPost: true, linkedAs: 'bunny' });
    expect(ready.detail).toContain('@bunny');
    expect(socialStatus(ws, 'b', 'instagram', connected({ hasProfile: true, linked: [{ platform: 'instagram', name: 'bunny', refresh: true }] }))).toMatchObject({ kind: 'relink', canPost: true, action: { kind: 'link' } });
  });

  it('needs the X app keys before X can post when X is linked', () => {
    const ws = base();
    const linked = { hasProfile: true, linked: [{ platform: 'x' as const, name: 'bunny', refresh: false }] };
    expect(socialStatus(ws, 'b', 'x', connected(linked, false))).toMatchObject({ kind: 'no-x-keys', canPost: false, action: { kind: 'x-keys' } });
    expect(socialStatus(ws, 'b', 'x', connected(linked, true))).toMatchObject({ kind: 'ready', canPost: true });
  });

  it('sums a brand up from linked socials without nagging about skipped ones', () => {
    const ws = base();
    expect(brandSummary(brandStatuses(ws, 'b', { ayrshare: { connected: false, xKeys: false } })).short).toBe('Connect Ayrshare to post');
    expect(brandSummary(brandStatuses(ws, 'b', connected({ hasProfile: false, linked: [] }))).short).toBe('Set up posting');
    expect(brandSummary(brandStatuses(ws, 'b', connected())).short).toBe('No socials linked');
    const one = connected({ hasProfile: true, linked: [{ platform: 'instagram', name: 'bunny', refresh: false }] });
    const statuses = brandStatuses(ws, 'b', one);
    expect(linkedStatuses(statuses).map((s) => s.platform)).toEqual(['instagram']);
    expect(brandSummary(statuses).text).toBe('Ready to post on 1 social');
    expect(needsAttention(socialStatus(ws, 'b', 'tiktok', one))).toBe(false);
    expect(needsAttention(socialStatus(ws, 'b', 'instagram', one))).toBe(false);
    expect(chipLabel(socialStatus(ws, 'b', 'tiktok', one))).toBe('Not linked');
  });

  it('labels how far a video is', () => {
    const video = { id: 'v', brandId: 'b', categoryId: 'c', title: 'Hop', mediaSource: '', caption: '', posted: ['instagram' as const], createdAt: 1 };
    expect(progressLabel(videoProgress(video, ['instagram', 'tiktok']))).toBe('Posted on 1 of 2');
    expect(progressLabel(videoProgress({ ...video, posted: ['instagram', 'tiktok'] }, ['instagram', 'tiktok']))).toBe('Posted everywhere');
    expect(progressLabel(videoProgress({ ...video, posted: [] }, ['instagram']), 1)).toBe('Scheduled');
    expect(progressLabel(videoProgress({ ...video, posted: [] }, []))).toBe('No socials linked');
  });
});
