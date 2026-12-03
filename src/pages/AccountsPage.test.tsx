import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccountsPage, { groupByBrand } from './AccountsPage';
import { migrateWorkspace } from '../brands';
import type { Account, Workspace } from '../model';

vi.mock('../profileService', () => ({ openProfilePage: vi.fn(), onPasswordSaved: () => () => undefined, hasAccountPassword: vi.fn(async () => false), revealAccountPassword: vi.fn(), setAccountPassword: vi.fn(), exportSignIns: vi.fn(), exportAccountsJson: vi.fn(), importSignIns: vi.fn() }));
afterEach(cleanup);
const account = (id: string, platform: Account['platform'], label: string, status: Account['status'] = 'active'): Account => ({ id, platform, label, handle: 'softwings', status, notes: '', signupEmail: 'softwings25@gmail.com' });
const accounts = [account('1', 'x', 'Soft Wings'), account('2', 'instagram', 'soft wings '), { ...account('3', 'youtube', 'Clip Lab'), handle: 'cliplab' }, { ...account('4', 'instagram', 'Clip Lab'), handle: 'cliplab' }];
const workspace = (list: Account[] = accounts): Workspace => migrateWorkspace({ businessName: '', brands: [], accounts: list, channels: [] });
const renderPage = (props: Partial<Parameters<typeof AccountsPage>[0]> = {}) => render(<AccountsPage workspace={workspace()} loaded busy={false} onNewBrand={vi.fn()} {...props}/>);

async function openBrand(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: `Open ${name}` }));
  await user.click(screen.getByRole('tab', { name: /^Socials/ }));
  return user;
}

describe('brands page', () => {
  it('groups older accounts under one brand by name, in platform order', () => {
    const brands = groupByBrand(workspace());
    expect(brands.map((item) => item.brand.name)).toEqual(['Soft Wings', 'Clip Lab']);
    expect(brands[0].accounts.map((item) => item.platform)).toEqual(['instagram', 'x']);
  });

  it('lists brands with what is linked and scheduled, and offers New brand and Sign-ins', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Brands' })).toBeInTheDocument();
    const card = screen.getByRole('button', { name: 'Open Soft Wings' });
    expect(within(card).getByText('No socials linked yet')).toBeInTheDocument();
    expect(within(card).getByText('scheduled')).toBeInTheDocument();
    expect(within(card).getByText('ready to schedule')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Clip Lab' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Sign-ins' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /New brand/ }).length).toBeGreaterThan(0);
  });

  it('opens a brand to its videos and shows simplified Socials with inline login vault', async () => {
    const onSave = vi.fn(async () => true);
    renderPage({ onSave });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Soft Wings' }));
    expect(screen.getByRole('tab', { name: 'Videos' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Videos', 'Stories', 'Inspirationals', 'Schedule', 'Results', expect.stringMatching(/^Socials/)]);
    await user.click(screen.getByRole('tab', { name: /^Socials/ }));
    const socials = screen.getByRole('region', { name: 'Soft Wings socials' });
    expect(within(socials).getByRole('listitem', { name: 'Instagram social' })).toBeInTheDocument();
    expect(within(socials).getByRole('listitem', { name: 'TikTok social' })).toBeInTheDocument();
    expect(screen.queryByText('Bio')).not.toBeInTheDocument();
    await user.click(within(socials).getByRole('button', { name: 'TikTok login' }));
    await user.click(within(socials).getByRole('button', { name: /Edit username & email/ }));
    await user.type(within(socials).getByLabelText('Username'), 'softwings_tt');
    await user.click(within(socials).getByRole('button', { name: 'Save login' }));
    expect(onSave).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /All brands/ }));
    expect(screen.getByRole('button', { name: 'Open Clip Lab' })).toBeInTheDocument();
  });

  it('deletes a whole brand', async () => {
    const onRemoveBrand = vi.fn();
    renderPage({ onRemoveBrand });
    const user = await openBrand('Soft Wings');
    await user.click(screen.getByRole('button', { name: 'Delete Soft Wings' }));
    expect(onRemoveBrand).toHaveBeenCalledWith(expect.objectContaining({ name: 'Soft Wings' }));
  });

  it('searches brands by name or username', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole('searchbox'), 'clipl');
    expect(screen.queryByRole('button', { name: 'Open Soft Wings' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Clip Lab' })).toBeInTheDocument();
  });

  it('shows a clear start when there are no brands', () => {
    renderPage({ workspace: workspace([]) });
    expect(screen.getByText('No brands yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'New brand' })[0]).toBeEnabled();
  });

  it('renames a brand', async () => {
    const onRenameBrand = vi.fn(async () => true);
    renderPage({ onRenameBrand });
    const user = await openBrand('Soft Wings');
    await user.click(screen.getByRole('button', { name: 'Rename Soft Wings' }));
    const input = screen.getByLabelText('Brand name');
    await user.clear(input);
    await user.type(input, 'Fluffy Bunny{Enter}');
    expect(onRenameBrand).toHaveBeenCalledWith(expect.objectContaining({ name: 'Soft Wings' }), 'Fluffy Bunny');
    expect(screen.queryByLabelText('Brand name')).not.toBeInTheDocument();
  });
});
