import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runTool, TOOL_SPECS, type ToolContext } from './tools';
import type { Account, Workspace } from '../model';
import * as sources from '../videoSourcesService';

vi.mock('../videoSourcesService', () => ({ listVideoSources: vi.fn(), generateVideo: vi.fn() }));

const account: Account = { id: 'a1', platform: 'instagram', label: 'Studio', handle: 'studio', status: 'active', notes: '', signupEmail: 'me@example.com', brandId: 'b1' };
function context(workspace: Workspace, approve = true) {
  let current = workspace;
  const ctx: ToolContext & { current: () => Workspace } = {
    getWorkspace: () => current,
    saveWorkspace: vi.fn(async (next: Workspace) => { current = next; return next; }),
    navigate: vi.fn(),
    confirm: vi.fn(async () => approve),
    current: () => current,
  };
  return ctx;
}
const workspace = (): Workspace => ({ businessName: 'Example LLC', brands: [{ id: 'b1', name: 'Studio', notes: '' }], accounts: [account], channels: [] });

beforeEach(() => vi.resetAllMocks());

describe('assistant tools', () => {
  it('generates video with the active source, or a named one, using that provider\'s durations', async () => {
    vi.mocked(sources.listVideoSources).mockResolvedValue({ active: 'grok', sources: [
      { id: 'bad', name: 'Old', provider: 'kling', status: 'rejected', checkedAt: 1, creditsRemaining: null, detail: null },
      { id: 'main', name: 'Main', provider: 'kling', status: 'verified', checkedAt: 1, creditsRemaining: 10, detail: null },
      { id: 'grok', name: 'Grok', provider: 'grok', status: 'verified', checkedAt: 1, creditsRemaining: null, detail: null },
    ] });
    vi.mocked(sources.generateVideo).mockResolvedValue({ id: 't1', status: 'pending', message: null, videoUrl: null, sourceId: 'grok', sourceName: 'Grok', provider: 'grok' });
    const ctx = context(workspace());
    expect(await runTool('generate_video', { prompt: 'A city' }, ctx)).toMatchObject({ started: true, source: 'Grok' });
    expect(sources.generateVideo).toHaveBeenLastCalledWith('grok', 'A city', '9:16', 15);
    await runTool('generate_video', { prompt: 'A city', source: 'main', duration: 15 }, ctx);
    expect(sources.generateVideo).toHaveBeenLastCalledWith('main', 'A city', '9:16', 10);
    await expect(runTool('generate_video', { prompt: 'A city', source: 'Old' }, ctx)).rejects.toThrow('No usable video source named Old');
  });

  it('declares only clean post-Ayrshare tools and none for passwords, emails or form filling', () => {
    const names = TOOL_SPECS.map((tool) => tool.function.name);
    expect(names).toEqual(['get_workspace', 'save_account_profile', 'list_video_queue', 'generate_video', 'go_to_page']);
  });

  it('saves and updates stored social login details without dropping existing fields', async () => {
    const ctx = context(workspace());
    await runTool('save_account_profile', { platform: 'tiktok', brandId: 'b1', handle: '@clips', signupEmail: 'studio+tt@example.com' }, ctx);
    expect(ctx.current().accounts).toHaveLength(2);
    expect(ctx.current().accounts[1]).toMatchObject({ platform: 'tiktok', brandId: 'b1', label: 'Studio', handle: 'clips', signupEmail: 'studio+tt@example.com', status: 'active' });
    await runTool('save_account_profile', { accountId: 'a1', handle: '@studio25' }, ctx);
    expect(ctx.current().accounts[0]).toMatchObject({ id: 'a1', handle: 'studio25', signupEmail: 'me@example.com' });
  });
});
