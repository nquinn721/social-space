import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrandAccounts from './BrandAccounts';
import type { Account, Brand, Workspace } from './model';
import type { Ayrshare } from './useAyrshare';
import type { BrandSocials } from './ayrshareService';

vi.mock('./profileService', () => ({
  openProfilePage: vi.fn(async () => {}),
  hasAccountPassword: vi.fn(async () => false),
  revealAccountPassword: vi.fn(async () => 'secret'),
  setAccountPassword: vi.fn(async () => {}),
  onPasswordSaved: () => () => undefined,
}));
import * as profile from './profileService';

const ayrshare = vi.hoisted(() => ({ value: {} as Partial<Ayrshare> }));
vi.mock('./useAyrshare', () => ({ useAyrshare: () => ayrshare.value }));

const brand: Brand = { id: 'b1', name: 'Soft Wings', notes: '' };
const profileRow = (id: string, platform: Account['platform'], extra: Partial<Account> = {}): Account => ({ id, platform, label: 'Soft Wings', handle: 'softwings', status: 'active', notes: '', brandId: 'b1', signupEmail: 'softwings25+softwings@gmail.com', ...extra });
const workspaceOf = (accounts: Account[]): Workspace => ({ businessName: '', brands: [brand], accounts, channels: [] });

function setAyrshare(connected: boolean, socials?: BrandSocials | null, xKeys = true) {
  ayrshare.value = {
    status: { connected, working: connected ? true : null, xKeys, account: connected ? 'nate@softwings.com' : null, detail: null },
    brands: socials === undefined ? {} : { b1: { socials } },
    inputs: () => ({ ayrshare: { connected, xKeys }, socials }),
    createProfile: vi.fn(async () => {}), adoptProfile: vi.fn(async () => {}), link: vi.fn(async () => {}), refreshBrand: vi.fn(async () => {}),
  };
}
beforeEach(() => { vi.clearAllMocks(); setAyrshare(true, { hasProfile: true, linked: [] }); });
afterEach(cleanup);

function show(accounts: Account[], extra: Partial<Parameters<typeof BrandAccounts>[0]> = {}) {
  return render(<BrandAccounts workspace={workspaceOf(accounts)} brand={brand} accounts={accounts} loaded busy={false} {...extra}/>);
}

describe('brand socials', () => {
  it('sends Connect Ayrshare to Settings when Ayrshare is not connected', async () => {
    setAyrshare(false);
    const navigate = vi.fn();
    show([], { onNavigate: navigate });
    await userEvent.setup().click(screen.getByRole('button', { name: /Connect Ayrshare/ }));
    expect(navigate).toHaveBeenCalledWith('settings', 'ayrshare');
  });

  it('makes the brand its Ayrshare profile in one click, or takes a pasted profile key', async () => {
    setAyrshare(true, { hasProfile: false, linked: [] });
    show([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Set up posting/ }));
    expect(ayrshare.value.createProfile).toHaveBeenCalledWith(brand);
    await user.click(screen.getByRole('button', { name: 'Already have a profile key?' }));
    await user.type(screen.getByLabelText('Ayrshare profile key'), 'KEY-123');
    await user.click(screen.getByRole('button', { name: 'Use it' }));
    expect(ayrshare.value.adoptProfile).toHaveBeenCalledWith(brand, 'KEY-123');
  });

  it('shows linked socials from Ayrshare without blocking on saved email and has one Link socials button', async () => {
    setAyrshare(true, { hasProfile: true, linked: [{ platform: 'instagram', name: 'softwings25', refresh: false }, { platform: 'tiktok', name: 'softwings', refresh: false }] });
    show([profileRow('ig', 'instagram', { signupEmail: 'softwings25@gmail.com' })]);
    const igRow = screen.getByRole('listitem', { name: 'Instagram social' });
    expect(within(igRow).getByText('Ready')).toBeInTheDocument();
    expect(within(igRow).queryByText('Uses main Gmail')).not.toBeInTheDocument();
    const xRow = screen.getByRole('listitem', { name: 'X social' });
    expect(within(xRow).getByText('Not linked')).toBeInTheDocument();
    expect(within(xRow).queryByRole('button', { name: /Link X/ })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Link socials/ }));
    expect(ayrshare.value.link).toHaveBeenCalledWith(brand);
    await user.click(within(igRow).getByRole('button', { name: 'Open Instagram profile' }));
    expect(profile.openProfilePage).toHaveBeenCalledWith('instagram', 'softwings25');
  });

  it('stores and edits username, email and password inline under Login without any heavy drawer', async () => {
    setAyrshare(true, { hasProfile: true, linked: [{ platform: 'tiktok', name: 'softwings', refresh: false }] });
    const onSaveLogin = vi.fn(async () => 'tt-new');
    show([], { onSaveLogin });
    const user = userEvent.setup();
    const ttRow = screen.getByRole('listitem', { name: 'TikTok social' });
    await user.click(within(ttRow).getByRole('button', { name: 'TikTok login' }));
    await user.type(within(ttRow).getByLabelText(/New password for TikTok/), 'my-secret-pw');
    await user.click(within(ttRow).getByRole('button', { name: 'Save' }));
    expect(onSaveLogin).toHaveBeenCalledWith('tiktok', { handle: 'softwings', signupEmail: '' });
    expect(profile.setAccountPassword).toHaveBeenCalledWith('tt-new', 'my-secret-pw');

    await user.click(within(ttRow).getByRole('button', { name: /Edit username & email/ }));
    const handleInput = within(ttRow).getByLabelText('Username');
    await user.clear(handleInput);
    await user.type(handleInput, '@softwings_tt');
    await user.type(within(ttRow).getByLabelText('Email'), 'softwings25+tt@gmail.com');
    await user.click(within(ttRow).getByRole('button', { name: 'Save login' }));
    expect(onSaveLogin).toHaveBeenLastCalledWith('tiktok', { accountId: undefined, handle: 'softwings_tt', signupEmail: 'softwings25+tt@gmail.com' });
  });
});
