import { useMemo, useState } from 'react';
import { ArrowLeft, Pencil, Search, Trash2, UserPlus, UsersRound, Wand2 } from 'lucide-react';
import VideoLibrary from '../VideoLibrary';
import SeriesPanel from '../SeriesPanel';
import InspirationalsPanel from '../InspirationalsPanel';
import BrandSchedule from '../BrandSchedule';
import ResultsPage from './ResultsPage';
import { useAyrshare } from '../useAyrshare';
import type { BrandTab, OpenBrand } from '../App';
import { createAccount, getPlatform, PLATFORMS, type Account, type Brand, type BrandImage, type Platform, type View, type Workspace } from '../model';
import { migrateWorkspace } from '../brands';
import BrandAccounts, { type LoginDraft } from '../BrandAccounts';
import { needsAttention, useAllStatuses, useBrandStatuses } from '../brandStatus';
import BrandCard from '../BrandCard';
import BrandPicture, { BrandAvatar } from '../BrandPicture';
import { BrandMark, PageHeader } from '../ui';
import '../brands.css';
import SignIns from '../SignIns';

type Props = {
  workspace: Workspace;
  loaded: boolean;
  busy: boolean;
  onNewBrand: () => void;
  /** Saves a stored login record (from Sign-ins or inline on Socials). */
  onSaveAccount?: (account: Account) => Promise<void>;
  /** Saves a workspace rebuilt from a sign-in backup. */
  onRestore?: (next: Workspace, message: string) => Promise<boolean | undefined>;
  /** The brand page that is open (and its tab), kept by the app so other pages can open a brand. */
  openBrand?: OpenBrand;
  onOpenBrand?: (open: OpenBrand) => void;
  /** Saves workspace changes made on a brand's tabs. */
  onSave?: (next: Workspace, message: string) => Promise<boolean | undefined>;
  /** Goes to Settings → Ayrshare or Grok. */
  onNavigate?: (view: View, section?: string) => void;
  /** Removes a brand with all its saved logins and videos from the app (asks first). */
  onRemoveBrand?: (brand: Brand) => void;
  /** Renames a brand in the app. */
  onRenameBrand?: (brand: Brand, name: string) => Promise<boolean | undefined>;
  /** Opens on this tab of the brands list, e.g. Sign-ins. */
  startTab?: 'brands' | 'sign-ins';
};
type BrandGroup = { key: string; brand: Brand; accounts: Account[] };
const ORDER = PLATFORMS.map((platform) => platform.id);
const byPlatform = (a: Account, b: Account) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform);

/** Each brand with its stored login records in platform order. Accounts saved before brands existed are grouped by name. */
export function groupByBrand(workspace: Pick<Workspace, 'accounts'> & Partial<Workspace>): BrandGroup[] {
  const { brands, accounts } = migrateWorkspace(workspace);
  return brands.map((brand) => ({ key: brand.id, brand, accounts: accounts.filter((account) => account.brandId === brand.id).sort(byPlatform) }));
}

export default function AccountsPage({ workspace, loaded, busy, onNewBrand, onSaveAccount, onRestore, openBrand, onOpenBrand, onSave, onRemoveBrand, onRenameBrand, onNavigate, startTab }: Props) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'brands' | 'sign-ins'>(startTab ?? 'brands');
  const [localOpen, setLocalOpen] = useState<OpenBrand>(null);
  const opened = onOpenBrand ? openBrand ?? null : localOpen;
  const setOpened = onOpenBrand ?? setLocalOpen;
  const openId = opened?.id ?? null;
  const brandTab = opened?.tab ?? 'content';
  const showBrandTab = (next: BrandTab) => { if (opened) setOpened({ ...opened, tab: next }); };
  const ayrshare = useAyrshare();
  const [renaming, setRenaming] = useState<string | null>(null);
  const migrated = useMemo(() => { const moved = migrateWorkspace(workspace); return { ...workspace, brands: moved.brands, accounts: moved.accounts }; }, [workspace]);
  const groups = useMemo(() => groupByBrand(migrated), [migrated]);
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase().replace(/^@/, '');
    return groups.filter((group) => !text || group.brand.name.toLowerCase().includes(text)
      || group.accounts.some((account) => account.handle.toLowerCase().includes(text) || (account.displayName ?? '').toLowerCase().includes(text)));
  }, [groups, query]);
  const open = groups.find((group) => group.brand.id === openId);
  const statuses = useBrandStatuses(migrated, open?.brand.id);
  const allStatuses = useAllStatuses(migrated);

  async function saveBrandImage(brand: Brand, image: BrandImage | undefined, message: string) {
    if (!onSave) return false;
    const known = workspace.brands.some((item) => item.id === brand.id);
    const brands = known ? workspace.brands.map((item) => item.id === brand.id ? { ...item, image } : item) : [...workspace.brands, { ...brand, image }];
    return onSave({ ...workspace, brands }, message);
  }

  /** Saves or creates a brand's stored login record for one social, returning its id for Credential Manager. */
  async function saveBrandLogin(brand: Brand, platform: Platform, draft: LoginDraft): Promise<string | undefined> {
    if (!onSave) return undefined;
    const existing = draft.accountId
      ? workspace.accounts.find((item) => item.id === draft.accountId)
      : workspace.accounts.find((item) => item.brandId === brand.id && item.platform === platform);
    const record: Account = existing
      ? { ...existing, handle: draft.handle, signupEmail: draft.signupEmail }
      : { ...createAccount(platform, brand.name, draft.handle, 'active', ''), brandId: brand.id, signupEmail: draft.signupEmail };
    const accounts = existing
      ? workspace.accounts.map((item) => item.id === record.id ? record : item)
      : [...workspace.accounts, record];
    const ok = await onSave({ ...workspace, accounts }, `Saved ${getPlatform(platform).name} login for ${brand.name}.`);
    return ok === false ? undefined : record.id;
  }

  const actions = <button className="primary-button" disabled={!loaded} onClick={onNewBrand}><UserPlus size={16}/> New brand</button>;
  const tabs = <div className="segmented account-tabs" role="tablist" aria-label="Brands view"><button type="button" role="tab" aria-selected={tab === 'brands'} aria-pressed={tab === 'brands'} onClick={() => setTab('brands')}>Brands</button><button type="button" role="tab" aria-selected={tab === 'sign-ins'} aria-pressed={tab === 'sign-ins'} onClick={() => setTab('sign-ins')}>Sign-ins</button></div>;

  if (open && tab === 'brands') {
    const { brand, accounts } = open;
    const lead = accounts.find((account) => account.imagePath) ?? accounts[0];
    const linked = ayrshare.brands[brand.id]?.socials?.linked ?? [];
    const attention = statuses.filter(needsAttention).filter((status) => status.kind !== 'no-ayrshare');
    const setupNeeded = attention.some((status) => status.kind === 'no-brand-profile');
    const attentionCount = setupNeeded ? 1 : attention.length;
    const brandTabs: { id: BrandTab; label: string }[] = [
      { id: 'content', label: 'Videos' },
      ...(onSave ? [{ id: 'series' as const, label: 'Stories' }, { id: 'inspirationals' as const, label: 'Inspirationals' }] : []),
      { id: 'schedule', label: 'Schedule' },
      { id: 'results', label: 'Results' },
      { id: 'accounts', label: attentionCount ? `Socials (${attentionCount})` : 'Socials' },
    ];
    return <>
      <button type="button" className="text-button back-link" onClick={() => { setOpened(null); setRenaming(null); }}><ArrowLeft size={15}/> All brands</button>
      <div className="brand-hero">
        <BrandAvatar brand={brand} lead={lead}/>
        <div>{renaming === null
          ? <h1>{brand.name}{onRenameBrand && <button type="button" className="icon-button rename-brand" aria-label={`Rename ${brand.name}`} disabled={!loaded || busy} onClick={() => setRenaming(brand.name)}><Pencil size={15}/></button>}</h1>
          : <form className="inline-add rename-form" onSubmit={(event) => { event.preventDefault(); const name = renaming.trim(); if (name && onRenameBrand) void onRenameBrand(brand, name).then((ok) => { if (ok) setRenaming(null); }); }}>
            <label htmlFor="brand-name" className="sr-only">Brand name</label><input id="brand-name" autoFocus maxLength={120} value={renaming} onChange={(event) => setRenaming(event.target.value)}/>
            <button className="primary-button small-button" disabled={!renaming.trim() || busy}>Save</button><button type="button" className="ghost-button small-button" onClick={() => setRenaming(null)}>Cancel</button>
          </form>}
          <p className="brand-linked"><span className="today-socials">{linked.map((item) => <BrandMark key={item.platform} platform={item.platform} small/>)}</span>
            {linked.length ? `${linked.length} ${linked.length === 1 ? 'social' : 'socials'} linked in Ayrshare` : 'No socials linked in Ayrshare yet'}
            {attentionCount > 0 && <button type="button" className="status-chip tone-todo" onClick={() => showBrandTab('accounts')}><span className="dot"/>{setupNeeded ? 'Set up posting' : `${attentionCount} ${attentionCount === 1 ? 'needs' : 'need'} you`}</button>}</p></div>
        <div className="heading-buttons">
          <button className="primary-button" disabled={!loaded} onClick={() => { showBrandTab('content'); window.setTimeout(() => document.querySelector<HTMLElement>('.make-video, .library-toolbar')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 50); }}><Wand2 size={15}/> Make a video</button>
        </div>
      </div>
      <div className="segmented account-tabs brand-tabs" role="tablist" aria-label={`${brand.name} sections`}>
        {brandTabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={brandTab === item.id} aria-pressed={brandTab === item.id} onClick={() => showBrandTab(item.id)}>{item.label}</button>)}
      </div>
      {brandTab === 'schedule' ? <BrandSchedule workspace={workspace} brand={brand} loaded={loaded} busy={busy} onSave={onSave} onOpenBrand={(id, next) => setOpened({ id, tab: next ?? 'content' })}/>
      : brandTab === 'results' ? <ResultsPage workspace={workspace} brandId={brand.id} onOpenSettings={onNavigate ? () => onNavigate('settings', 'ayrshare') : undefined}/>
      : brandTab === 'series' && onSave ? <SeriesPanel workspace={workspace} brand={brand} loaded={loaded} busy={busy} onSave={onSave} onManageSources={onNavigate ? () => onNavigate('settings', 'grok') : undefined}/>
      : brandTab === 'inspirationals' && onSave ? <InspirationalsPanel workspace={workspace} brand={brand} loaded={loaded} busy={busy} onSave={onSave} onManageSources={onNavigate ? () => onNavigate('settings', 'grok') : undefined} onOpenSchedule={() => showBrandTab('schedule')}/>
      : brandTab === 'content' ? (onSave ? <VideoLibrary workspace={workspace} loaded={loaded} busy={busy} onSave={onSave} brandId={brand.id}
        onManageSources={onNavigate ? () => onNavigate('settings', 'grok') : undefined} onShowAccounts={() => showBrandTab('accounts')}
        onOpenSettings={onNavigate ? () => onNavigate('settings', 'ayrshare') : undefined}/> : null) : <>
      <BrandAccounts workspace={migrated} brand={brand} accounts={accounts} loaded={loaded} busy={busy}
        onSaveLogin={onSave ? (platform, draft) => saveBrandLogin(brand, platform, draft) : undefined} onNavigate={onNavigate}/>
      {onSave && <BrandPicture brand={brand} accounts={accounts} busy={busy} onNavigate={onNavigate} onSaveImage={(image, message) => saveBrandImage(brand, image, message)}/>}
      {onRemoveBrand && <div className="danger-zone"><button type="button" className="remove-button" disabled={!loaded || busy} onClick={() => onRemoveBrand(brand)}><Trash2 size={14}/> Delete {brand.name}</button><small>Removes the brand, its saved logins and its videos from Social Space. Accounts on Ayrshare and each social stay as they are.</small></div>}
      </>}
    </>;
  }

  return <>
    <PageHeader eyebrow="Your brands" title="Brands" description="Each brand is one Ayrshare profile. Its videos go to every social linked to it." actions={actions}/>
    {tabs}
    {tab === 'sign-ins' ? <SignIns workspace={workspace} busy={busy} onSaveAccount={onSaveAccount} onRestore={onRestore ?? (async () => false)}/> : groups.length === 0 ? <section className="card empty-state">
      <div className="empty-icon"><UsersRound size={22}/></div>
      <strong>No brands yet</strong>
      <p>New brand makes its Ayrshare profile, then you link whichever socials you want. Moving to a new PC? Restore your backup under Sign-ins.</p>
      <div className="heading-buttons">{actions}</div>
    </section> : <>
      <div className="toolbar"><label className="search-input"><span className="sr-only">Search brands</span><Search size={15}/><input type="search" placeholder="Search brands or usernames" value={query} onChange={(event) => setQuery(event.target.value)}/></label></div>
      {shown.length === 0 && <p className="footnote">No brands match that search.</p>}
      <div className="brand-cards">{shown.map(({ brand, accounts }) => <BrandCard key={brand.id} brand={brand} accounts={accounts} workspace={workspace}
        statuses={allStatuses[brand.id] ?? []} onOpen={() => { setTab('brands'); setOpened({ id: brand.id, tab: 'content' }); }}/>)}
        {!query && <button type="button" className="brand-card new" disabled={!loaded} onClick={onNewBrand}><UserPlus size={20}/><strong>New brand</strong><small>Makes its Ayrshare profile, then you link its socials</small></button>}</div>
    </>}
  </>;
}
