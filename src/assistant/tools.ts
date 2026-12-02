import { createAccount, PLATFORMS, VIEWS, type Account, type Platform, type View, type Workspace } from '../model';
import { generateVideo, listVideoSources } from '../videoSourcesService';
import { PROVIDERS } from '../videoProviders';
import type { ToolSpec } from './grokClient';

export type ConfirmRequest = { title: string; detail: string };
export type ToolContext = {
  getWorkspace(): Workspace;
  saveWorkspace(next: Workspace): Promise<Workspace>;
  navigate(view: View): void;
  /** Asks the user in the chat panel; resolves true only if they approve. */
  confirm(request: ConfirmRequest): Promise<boolean>;
};
export type ToolResult = Record<string, unknown>;

const PLATFORM_IDS = PLATFORMS.map((platform) => platform.id);

export const SYSTEM_PROMPT = `You are the assistant inside Social Space, a desktop app where the user manages their brands across Instagram, TikTok, YouTube, Facebook and X through Ayrshare.
You can inspect the workspace, save stored social login details (username and email; passwords live in Windows Credential Manager and you never see them), list what is scheduled or posted through Ayrshare, start AI video generation (Kling or Grok, whichever video source is active), and switch app pages.
Rules:
- Ayrshare manages linking, scheduling and posting for each brand. Stored logins in Social Space are purely for the user's reference.
- Paid video generation asks the user to approve first. If they decline, accept it and do not retry.
- Use tools instead of guessing. Be brief and friendly.`;

const str = (description: string) => ({ type: 'string', description });
export const TOOL_SPECS: ToolSpec[] = [
  { type: 'function', function: { name: 'get_workspace', description: 'List the brands, stored social logins (ids, usernames, emails), and business name.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'save_account_profile', description: 'Save or update a stored social login (username and email) for a brand.', parameters: { type: 'object', properties: {
    accountId: str('Existing login id to update'), brandId: str('Brand id when adding a new login'), platform: { type: 'string', enum: PLATFORM_IDS }, label: str('Brand or account name'), handle: str('Username without @'),
    signupEmail: str('Email address saved for reference') }, required: ['platform'] } } },
  { type: 'function', function: { name: 'list_video_queue', description: 'List every video with where it is posted and when it is scheduled to go up on each social (through Ayrshare).', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'generate_video', description: 'Start an AI video with the active video source, or a named one (paid; asks the user first).', parameters: { type: 'object', properties: { prompt: str('Video prompt'), source: str('Name of the video source to use; omit to use the active one'), aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] }, duration: { type: 'number', enum: [5, 8, 10, 15] } }, required: ['prompt'] } } },
  { type: 'function', function: { name: 'go_to_page', description: 'Show a page of the app.', parameters: { type: 'object', properties: { page: { type: 'string', enum: VIEWS } }, required: ['page'] } } },
];

const text = (value: unknown) => typeof value === 'string' ? value.trim() : undefined;
const isPlatform = (value: unknown): value is Platform => PLATFORM_IDS.includes(value as Platform);
function findAccount(workspace: Workspace, id: unknown): Account {
  const account = workspace.accounts.find((item) => item.id === id);
  if (!account) throw new Error('No account with that id. Call get_workspace to see the ids.');
  return account;
}
function loginView(account: Account) {
  return { id: account.id, brandId: account.brandId, platform: account.platform, label: account.label, handle: account.handle, signupEmail: account.signupEmail ?? '' };
}

async function saveProfile(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const workspace = ctx.getWorkspace();
  const existing = args.accountId ? findAccount(workspace, args.accountId) : null;
  const platform = existing?.platform ?? args.platform;
  if (!isPlatform(platform)) throw new Error(`platform must be one of ${PLATFORM_IDS.join(', ')}.`);
  const brand = text(args.brandId) ? workspace.brands.find((item) => item.id === text(args.brandId)) : undefined;
  const label = text(args.label) || brand?.name || existing?.label || text(args.handle);
  if (!label) throw new Error('Give the account a brand or label.');
  const base = createAccount(platform, label, text(args.handle) ?? existing?.handle ?? '', 'active', existing?.notes ?? '');
  const account: Account = { ...existing, ...base, id: existing?.id ?? base.id, brandId: brand?.id ?? existing?.brandId };
  const email = text(args.signupEmail);
  if (email !== undefined) account.signupEmail = email;
  const accounts = existing ? workspace.accounts.map((item) => item.id === account.id ? account : item) : [...workspace.accounts, account];
  await ctx.saveWorkspace({ ...workspace, accounts });
  return { saved: loginView(account) };
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  switch (name) {
    case 'get_workspace': {
      const workspace = ctx.getWorkspace();
      return { businessName: workspace.businessName, brands: workspace.brands, accounts: workspace.accounts.map(loginView) };
    }
    case 'save_account_profile': return saveProfile(args, ctx);
    case 'list_video_queue': {
      const workspace = ctx.getWorkspace();
      const brand = (id: string) => workspace.brands.find((item) => item.id === id)?.name ?? '';
      return { videos: (workspace.videos ?? []).map((video) => ({ title: video.title, brand: brand(video.brandId), posted: video.posted,
        scheduled: Object.fromEntries(Object.entries(video.scheduled ?? {}).map(([platform, post]) => [platform, { state: post?.state, at: post ? new Date(post.at).toISOString() : undefined, error: post?.error }])) })) };
    }
    case 'generate_video': {
      const prompt = text(args.prompt);
      if (!prompt) throw new Error('The prompt is empty.');
      const aspectRatio = typeof args.aspectRatio === 'string' ? args.aspectRatio : '9:16';
      const wanted = (text(args.source) ?? '').toLowerCase();
      const { active, sources } = await listVideoSources();
      const usable = sources.filter((item) => item.status !== 'rejected');
      const source = wanted ? usable.find((item) => item.name.toLowerCase() === wanted) : usable.find((item) => item.id === active);
      if (!source) throw new Error(wanted ? `No usable video source named ${args.source}.` : 'No video source is set up. Add one under Video sources.');
      const provider = PROVIDERS[source.provider];
      const duration = provider.durations.includes(Number(args.duration)) ? Number(args.duration) : provider.defaultDuration;
      if (!await ctx.confirm({ title: `Generate a ${duration}s ${provider.name} video (${aspectRatio})?`, detail: `This uses paid credits from ${source.name}.\n\n${prompt}` })) return { started: false, note: 'The user declined.' };
      return { started: true, source: source.name, task: await generateVideo(source.id, prompt, aspectRatio, duration) };
    }
    case 'go_to_page': {
      if (!VIEWS.includes(args.page as View)) throw new Error('Unknown page.');
      ctx.navigate(args.page as View);
      return { shown: args.page };
    }
    default: throw new Error(`Unknown tool ${name}.`);
  }
}

export function errorText(reason: unknown) {
  return typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : 'The request failed.';
}
