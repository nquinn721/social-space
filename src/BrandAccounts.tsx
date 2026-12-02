import { Check, ChevronDown, Copy, ExternalLink, KeyRound, Link2, Loader2, Pencil, RefreshCw, Send, TriangleAlert } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { linkedStatuses, useBrandStatuses, type SocialStatus } from './brandStatus';
import { getPlatform, normalizeHandle, PLATFORMS, type Account, type Brand, type Platform, type View, type Workspace } from './model';
import { openProfilePage } from './profileService';
import { PasswordField } from './SignIns';
import { useAyrshare } from './useAyrshare';
import { BrandMark, errorText } from './ui';

export type LoginDraft = { accountId?: string; handle: string; signupEmail: string };

type Props = {
  workspace: Workspace;
  brand: Brand;
  /** Stored login records for this brand (optional reference data: username, email, password). */
  accounts: Account[];
  loaded: boolean;
  busy: boolean;
  /** Saves a social's stored username/email (creating a reference record if needed) and returns its account id. */
  onSaveLogin?: (platform: Platform, draft: LoginDraft) => Promise<string | undefined>;
  onNavigate?: (view: View, section?: string) => void;
};

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="muted">Not set</span>;
  return <span className="copy-text" title={value}><span>{value}</span><button type="button" className="icon-button" aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => undefined)}>{copied ? <Check size={13}/> : <Copy size={13}/>}</button></span>;
}

/**
 * The brand's Ayrshare connection in one compact bar: connect Ayrshare, create or adopt the brand's
 * Ayrshare profile, and open Ayrshare's linking page.
 */
function BrandPosting({ brand, statuses, disabled, onNavigate }: { brand: Brand; statuses: SocialStatus[]; disabled: boolean; onNavigate?: (view: View, section?: string) => void }) {
  const ayrshare = useAyrshare();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [pasting, setPasting] = useState(false);
  const [profileKey, setProfileKey] = useState('');
  const status = ayrshare.status;
  const socials = ayrshare.brands[brand.id]?.socials;
  const linked = linkedStatuses(statuses);

  async function run(action: () => Promise<void>, done?: string) {
    if (working) return;
    setWorking(true); setError(''); setNote('');
    try { await action(); if (done) setNote(done); } catch (reason) { setError(errorText(reason)); } finally { setWorking(false); }
  }
  function adopt(event: FormEvent) {
    event.preventDefault();
    if (!profileKey.trim()) return;
    void run(async () => { await ayrshare.adoptProfile(brand, profileKey.trim()); setProfileKey(''); setPasting(false); }, `${brand.name}'s Ayrshare profile is set. Link its socials next.`);
  }

  let line: string; let tone: 'ok' | 'todo' | 'checking' | 'problem'; let body: ReactNode = null;
  if (status === null) { line = 'Checking Ayrshare…'; tone = 'checking'; }
  else if (!status.connected || status.working === false) {
    tone = 'todo'; line = 'Posting goes through Ayrshare. Connect it once under Settings, then link each brand here.';
    body = onNavigate ? <button type="button" className="primary-button small-button" onClick={() => onNavigate('settings', 'ayrshare')}><KeyRound size={14}/> Connect Ayrshare</button> : null;
  } else if (socials === undefined) { line = 'Asking Ayrshare which socials are linked…'; tone = 'checking'; }
  else if (socials === null) {
    tone = 'problem'; line = `Ayrshare couldn't be asked about ${brand.name}${ayrshare.brands[brand.id]?.error ? `: ${ayrshare.brands[brand.id]?.error}` : '.'}`;
    body = <button type="button" className="outline-button small-button" disabled={working} onClick={() => void run(() => ayrshare.refreshBrand(brand.id))}><RefreshCw size={14}/> Check again</button>;
  } else if (!socials.hasProfile) {
    tone = 'todo'; line = `${brand.name} needs its own Ayrshare profile, where its socials get linked. One click makes it.`;
    body = <>
      <button type="button" className="primary-button small-button" disabled={disabled || working} onClick={() => void run(() => ayrshare.createProfile(brand), `${brand.name} has its Ayrshare profile. Link its socials next.`)}>{working ? <Loader2 size={14} className="spin"/> : <Send size={14}/>} Set up posting</button>
      <button type="button" className="ghost-button small-button" disabled={working} onClick={() => setPasting((value) => !value)}>Already have a profile key?</button>
    </>;
  } else {
    tone = linked.length ? 'ok' : 'todo';
    line = linked.length === 0
      ? `Link whichever socials you want to post to on Ayrshare. Opens in a separate window for ${brand.name}.`
      : `Linked on Ayrshare: ${linked.map((item) => getPlatform(item.platform).name).join(', ')}.`;
    body = <>
      <button type="button" className={linked.length ? 'outline-button small-button' : 'primary-button small-button'} disabled={disabled || working} onClick={() => void run(() => ayrshare.link(brand), 'The linking page is open. Links show up here a few seconds after you allow them.')}><Link2 size={14}/> Link socials</button>
      <button type="button" className="ghost-button small-button" disabled={working} aria-label="Check links again" onClick={() => void run(() => ayrshare.refreshBrand(brand.id))}><RefreshCw size={14}/> Check</button>
    </>;
  }
  return <div className={`brand-posting tone-${tone}`} aria-label={`${brand.name} posting`}>
    <div className="brand-posting-line"><Send size={15}/><span>{tone === 'checking' && <Loader2 size={13} className="spin"/>} {line}</span></div>
    {body && <div className="heading-buttons">{body}</div>}
    {pasting && socials && !socials.hasProfile && <form className="inline-add" onSubmit={adopt}>
      <label htmlFor={`profile-key-${brand.id}`} className="sr-only">Ayrshare profile key</label>
      <input id={`profile-key-${brand.id}`} type="password" autoComplete="off" spellCheck={false} placeholder="Paste the brand's Ayrshare profile key" value={profileKey} onChange={(event) => setProfileKey(event.target.value)}/>
      <button className="primary-button small-button" disabled={working || !profileKey.trim()}>Use it</button>
    </form>}
    {note && <p className="footnote" role="status">{note}</p>}
    {error && <div className="error-message" role="alert">{error}</div>}
  </div>;
}

/**
 * A brand's socials in one clean card: Ayrshare status at the top, then one compact row per social
 * showing whether Ayrshare can post to it, with a collapsible Login drawer to store username, email
 * and password for reference.
 */
export default function BrandAccounts({ workspace, brand, accounts, loaded, busy, onSaveLogin, onNavigate }: Props) {
  const ayrshare = useAyrshare();
  const statuses = useBrandStatuses(workspace, brand.id);
  const [pageNote, setPageNote] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Partial<Record<Platform, { handle: string; signupEmail: string }>>>({});
  const [saving, setSaving] = useState<Partial<Record<Platform, boolean>>>({});
  const disabled = !loaded || busy;

  const accountOf = (platform: Platform): Account | undefined =>
    accounts.find((item) => item.platform === platform && item.status === 'active')
    ?? accounts.find((item) => item.platform === platform);

  async function link() {
    setPageNote('');
    try { await ayrshare.link(brand); setPageNote('The linking page is open. Links show up here a few seconds after you allow them.'); }
    catch (reason) { setPageNote(errorText(reason)); }
  }

  async function openPublic(platform: Platform, handle: string) {
    setPageNote('');
    try { await openProfilePage(platform, handle); }
    catch (reason) { setPageNote(errorText(reason, `Could not open the ${getPlatform(platform).name} profile.`)); }
  }

  function startEdit(platform: Platform, account: Account | undefined, linkedAs?: string) {
    setEditing((current) => ({
      ...current,
      [platform]: {
        handle: account?.handle || linkedAs || '',
        signupEmail: account?.signupEmail || '',
      },
    }));
  }

  function stopEdit(platform: Platform) {
    setEditing((current) => { const next = { ...current }; delete next[platform]; return next; });
  }

  async function saveEdit(event: FormEvent, platform: Platform, account: Account | undefined) {
    event.preventDefault();
    const draft = editing[platform];
    if (!draft || !onSaveLogin || saving[platform]) return;
    setSaving((current) => ({ ...current, [platform]: true }));
    setPageNote('');
    try {
      await onSaveLogin(platform, { accountId: account?.id, handle: normalizeHandle(draft.handle), signupEmail: draft.signupEmail.trim() });
      stopEdit(platform);
    } catch (reason) {
      setPageNote(errorText(reason, 'Could not save login details.'));
    } finally {
      setSaving((current) => ({ ...current, [platform]: false }));
    }
  }

  async function ensureLoginId(platform: Platform, account: Account | undefined, linkedAs?: string): Promise<string | undefined> {
    if (account?.id) return account.id;
    if (!onSaveLogin) return undefined;
    return onSaveLogin(platform, { handle: normalizeHandle(linkedAs ?? ''), signupEmail: '' });
  }

  return <section className="card brand-accounts" aria-label={`${brand.name} socials`}>
    <div className="brand-accounts-head"><h3>Socials</h3><small>Ayrshare manages linking and posting. Open Login on any row to view or save its username, email and password.</small></div>
    <BrandPosting brand={brand} statuses={statuses} disabled={disabled} onNavigate={onNavigate}/>
    {pageNote && <div className="notice conn-notice" role="status"><span>{pageNote}</span><button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setPageNote('')}>×</button></div>}
    <ul className="social-rows">{PLATFORMS.map(({ id: platform, name }) => {
      const account = accountOf(platform);
      const status = statuses.find((item) => item.platform === platform)!;
      const expanded = Boolean(open[platform]);
      const draft = editing[platform];
      const shownHandle = status.linkedAs || account?.handle || '';
      const cleanHandle = normalizeHandle(shownHandle);
      const subtitle = cleanHandle ? (platform === 'youtube' || platform === 'facebook' ? cleanHandle : `@${cleanHandle}`) : '';
      const tone = status.tone === 'ready' ? 'ok' : status.tone;
      const rowAction = status.kind === 'relink'
        ? <button type="button" className="primary-button small-button" disabled={disabled} onClick={() => void link()}>{status.action?.label ?? `Link ${name} again`}</button>
        : status.kind === 'no-x-keys' && onNavigate
          ? <button type="button" className="primary-button small-button" disabled={disabled} onClick={() => onNavigate('settings', 'ayrshare')}>Add X app keys</button>
          : null;
      const showNote = status.kind === 'relink' || status.kind === 'no-x-keys';
      return <li key={platform} className={`social-row tone-${tone}`} aria-label={`${name} social`}>
        <div className="social-row-main">
          <BrandMark platform={platform}/>
          <div className="social-row-title">
            <strong>{name}</strong>
            {subtitle && <small>{subtitle}</small>}
          </div>
          <span className="status-chip" title={status.detail}>{tone === 'checking' ? <Loader2 size={12} className="spin"/> : <span className="dot"/>}{status.label}</span>
          <span className="social-row-actions">
            {rowAction}
            {cleanHandle && <button type="button" className="ghost-button small-button" aria-label={`Open ${name} profile`} title={`Open ${name} in your browser`} onClick={() => void openPublic(platform, cleanHandle)}><ExternalLink size={14}/> Open</button>}
            <button type="button" className="ghost-button small-button" aria-expanded={expanded} aria-label={`${name} login`} onClick={() => setOpen((current) => ({ ...current, [platform]: !expanded }))}>Login <ChevronDown size={14} className={expanded ? 'flip' : ''}/></button>
          </span>
        </div>
        {showNote && <p className="social-row-note"><TriangleAlert size={12}/> {status.detail}</p>}
        {expanded && <div className="social-row-details">
          {draft ? <form className="login-edit-form" onSubmit={(event) => void saveEdit(event, platform, account)}>
            <div className="field-row">
              <div><label htmlFor={`login-handle-${brand.id}-${platform}`}>Username</label><input id={`login-handle-${brand.id}-${platform}`} value={draft.handle} maxLength={120} placeholder="@username" onChange={(event) => setEditing((current) => ({ ...current, [platform]: { ...draft, handle: event.target.value } }))}/></div>
              <div><label htmlFor={`login-email-${brand.id}-${platform}`}>Email</label><input id={`login-email-${brand.id}-${platform}`} type="email" value={draft.signupEmail} maxLength={320} placeholder="name@example.com" onChange={(event) => setEditing((current) => ({ ...current, [platform]: { ...draft, signupEmail: event.target.value } }))}/></div>
            </div>
            <div className="heading-buttons">
              <button className="primary-button small-button" disabled={disabled || saving[platform]}>{saving[platform] ? 'Saving…' : 'Save login'}</button>
              <button type="button" className="ghost-button small-button" disabled={saving[platform]} onClick={() => stopEdit(platform)}>Cancel</button>
            </div>
          </form> : <dl className="profile-signin" aria-label={`${name} login details`}>
            <div><dt>Username</dt><dd><CopyValue value={account?.handle ?? ''} label={`${name} username`}/></dd></div>
            <div><dt>Email</dt><dd><CopyValue value={account?.signupEmail ?? ''} label={`${name} email`}/></dd></div>
            <div><dt>{platform === 'youtube' ? 'Google password' : 'Password'}</dt><dd><PasswordField id={account?.id} label={`${name} ${cleanHandle ? `@${cleanHandle}` : brand.name}`} ensureId={() => ensureLoginId(platform, account, status.linkedAs)}/></dd></div>
          </dl>}
          {!draft && onSaveLogin && <div className="social-row-links">
            <button type="button" className="ghost-button small-button" disabled={disabled} onClick={() => startEdit(platform, account, status.linkedAs)}><Pencil size={14}/> Edit username & email</button>
          </div>}
          <p className="footnote">Stored on this PC for your reference. Ayrshare manages linking and posting.</p>
        </div>}
      </li>;
    })}</ul>
  </section>;
}
