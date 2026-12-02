import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, DatabaseBackup, Eye, EyeOff, FileJson, KeyRound, Pencil, Upload } from 'lucide-react';
import { getPlatform, normalizeHandle, PLATFORMS, type Account, type Workspace } from './model';
import { mergeRestored } from './brands';
import { exportAccountsJson, exportSignIns, hasAccountPassword, importSignIns, onPasswordSaved, revealAccountPassword, setAccountPassword } from './profileService';
import { BrandMark, errorText } from './ui';

const ORDER = PLATFORMS.map((platform) => platform.id);

/** One account's password: hidden until asked, copyable, and changeable or addable in place. */
export function PasswordCell({ account }: { account: Account }) {
  return <PasswordField id={account.id} label={`${getPlatform(account.platform).name} ${account.handle ? `@${account.handle}` : account.label}`}/>;
}

/** A saved password by its Credential Manager id. When `id` is absent, `ensureId` creates a login record on first save. */
export function PasswordField({ id, label, ensureId }: { id?: string; label: string; ensureId?: () => Promise<string | undefined> }) {
  const [saved, setSaved] = useState<boolean | null>(id ? null : false);
  const [value, setValue] = useState('');
  const [shown, setShown] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!id) { setSaved(false); setValue(''); setShown(false); return; }
    const check = () => { hasAccountPassword(id).then(setSaved).catch(() => setSaved(false)); setValue(''); setShown(false); };
    check();
    return onPasswordSaved(id, check);
  }, [id]);
  async function load() {
    if (value) return value;
    if (!id) throw new Error('No saved password yet.');
    const next = await revealAccountPassword(id);
    setValue(next);
    return next;
  }
  async function act(action: () => Promise<void>) { setNote(''); try { await action(); } catch (reason) { setNote(errorText(reason)); } }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    void act(async () => {
      const target = id ?? (ensureId ? await ensureId() : undefined);
      if (!target) throw new Error('Could not create a login entry for this password.');
      await setAccountPassword(target, draft);
      setValue(draft); setDraft(''); setSaved(true); setEditing(false); setShown(false); setNote('Saved.');
    });
  }
  if (saved === null) return <span className="muted">…</span>;
  if (!saved || editing) return <form className="password-edit" onSubmit={save}>
    <input type="password" aria-label={`New password for ${label}`} placeholder={saved ? 'New password' : 'Add password'} value={draft} onChange={(event) => setDraft(event.target.value)} autoComplete="off"/>
    <button className="outline-button small-button" disabled={!draft}>Save</button>
    {editing && <button type="button" className="ghost-button small-button" onClick={() => { setEditing(false); setDraft(''); }}>Cancel</button>}
    {note && <small role="status">{note}</small>}
  </form>;
  return <span className="password-cell">
    <code>{shown ? value : '••••••••••'}</code>
    <button type="button" className="icon-button" aria-label={`${shown ? 'Hide' : 'Show'} password for ${label}`} onClick={() => void act(async () => { if (!shown) await load(); setShown(!shown); })}>{shown ? <EyeOff size={14}/> : <Eye size={14}/>}</button>
    <button type="button" className="icon-button" aria-label={`Copy password for ${label}`} onClick={() => void act(async () => { await navigator.clipboard.writeText(await load()); setNote('Copied.'); })}><Copy size={14}/></button>
    <button type="button" className="icon-button" aria-label={`Edit saved password for ${label}`} title="Edit the saved copy" onClick={() => setEditing(true)}><Pencil size={14}/></button>
    {note && <small role="status">{note}</small>}
  </span>;
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  if (!text) return <span className="muted">Not set</span>;
  return <span className="copy-text"><span>{text}</span><button type="button" className="icon-button" aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => undefined)}>{copied ? <Check size={13}/> : <Copy size={14}/>}</button></span>;
}

type Props = {
  workspace: Workspace;
  busy: boolean;
  onSaveAccount?: (account: Account) => Promise<void>;
  onRestore: (next: Workspace, message: string) => Promise<boolean | undefined>;
  showBackup?: boolean;
};

/** Every saved social login (username, email and password) in one simple table, with encrypted backup and restore. */
export default function SignIns({ workspace, busy, onSaveAccount, onRestore, showBackup = true }: Props) {
  const [mode, setMode] = useState<'backup' | 'restore' | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftHandle, setDraftHandle] = useState('');
  const [draftEmail, setDraftEmail] = useState('');
  const brandName = (account: Account) => workspace.brands.find((brand) => brand.id === account.brandId)?.name ?? account.label;
  const rows = [...workspace.accounts].sort((a, b) => brandName(a).localeCompare(brandName(b)) || ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform));

  /** Plain-text export: every brand's saved logins and the Ayrshare keys. */
  function exportJson() {
    if (working) return;
    if (!window.confirm('The JSON file lists every username, email, password and API key in plain text, readable by anyone who opens it. Save it only somewhere private and delete it when you are done. Continue?')) return;
    setWorking(true); setError(''); setMessage('');
    exportAccountsJson()
      .then((file) => { if (file) setMessage(`Saved ${file}. It is not encrypted: keep it private and delete it when you are done.`); })
      .catch((reason) => setError(errorText(reason)))
      .finally(() => setWorking(false));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (working || !mode) return;
    setWorking(true); setError(''); setMessage('');
    (async () => {
      if (mode === 'backup') {
        const file = await exportSignIns(passphrase);
        if (file) setMessage(`Saved ${file}. Keep it somewhere safe, like a USB stick or cloud drive, and remember the passphrase. Without it the file can't be opened.`);
      } else {
        const restored = await importSignIns(passphrase);
        if (!restored) return;
        const merged = mergeRestored(workspace, restored.workspace);
        await onRestore(merged.workspace, `Restored ${restored.passwordsRestored} passwords and ${merged.added} missing accounts from the backup.`);
      }
      setPassphrase(''); setMode(null);
    })().catch((reason) => setError(errorText(reason))).finally(() => setWorking(false));
  }

  function startEdit(account: Account) {
    setEditingId(account.id);
    setDraftHandle(account.handle);
    setDraftEmail(account.signupEmail ?? '');
    setError('');
  }

  async function saveRow(event: FormEvent, account: Account) {
    event.preventDefault();
    if (!onSaveAccount || busy) return;
    setError('');
    try {
      await onSaveAccount({ ...account, handle: normalizeHandle(draftHandle), signupEmail: draftEmail.trim() });
      setEditingId(null);
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  return <section className="sign-ins" aria-label="Sign-ins">
    <div className="sign-ins-head">
      <div><h2><KeyRound size={16}/> Sign-ins</h2><p>{showBackup ? 'Your saved usernames, emails and passwords in one place. Passwords live in Windows Credential Manager on this PC.' : 'Your saved usernames, emails and passwords in one place.'}</p></div>
      {showBackup && <div className="heading-buttons">
        <button type="button" className="primary-button small-button" disabled={working} onClick={() => { setMode('backup'); setError(''); }}><DatabaseBackup size={14}/> Back up sign-ins</button>
        <button type="button" className="outline-button small-button" disabled={working} onClick={() => { setMode('restore'); setError(''); }}><Upload size={14}/> Restore</button>
        <button type="button" className="ghost-button small-button" disabled={working} onClick={exportJson}><FileJson size={14}/> Export JSON</button>
      </div>}
    </div>
    {mode && <form className="card backup-form" onSubmit={submit}>
      <label htmlFor="backup-passphrase">{mode === 'backup' ? 'Choose a passphrase to lock the backup file' : 'Passphrase of the backup file'}</label>
      <div className="inline-add"><input id="backup-passphrase" type="password" autoComplete="new-password" minLength={8} value={passphrase} onChange={(event) => setPassphrase(event.target.value)}/>
        <button className="primary-button small-button" disabled={working || passphrase.length < 8}>{working ? 'Working…' : mode === 'backup' ? 'Save backup file' : 'Choose file and restore'}</button>
        <button type="button" className="ghost-button small-button" disabled={working} onClick={() => { setMode(null); setPassphrase(''); }}>Cancel</button></div>
      <small>{mode === 'backup' ? 'At least 8 characters. The file holds every username, email and password, encrypted with this passphrase.' : 'Passwords go back into Credential Manager, and accounts missing here are added back.'}</small>
    </form>}
    {message && <p className="success-message" role="status">{message}</p>}
    {error && <div className="error-message" role="alert">{error}</div>}
    {rows.length === 0 ? <p className="footnote">No saved logins yet. Add one under any brand&apos;s Socials tab.</p> : <div className="card sign-ins-table" role="table" aria-label="All sign-ins">
      <div className="sign-ins-row head" role="row"><span role="columnheader">Social</span><span role="columnheader">Username</span><span role="columnheader">Email</span><span role="columnheader">Password</span></div>
      {rows.map((account, index) => {
        const isEditing = editingId === account.id;
        const name = getPlatform(account.platform).name;
        const brand = brandName(account);
        return <Fragment key={account.id}>
          {(index === 0 || brandName(rows[index - 1]) !== brand) && <div className="sign-ins-brand" role="row"><span role="cell">{brand}</span></div>}
          {isEditing ? <form className="sign-ins-row sign-ins-edit-row" onSubmit={(event) => void saveRow(event, account)}>
            <span><BrandMark platform={account.platform} small/> {name}</span>
            <span><input aria-label={`Edit username for ${name} ${brand}`} value={draftHandle} maxLength={120} placeholder="@username" onChange={(event) => setDraftHandle(event.target.value)}/></span>
            <span><input aria-label={`Edit email for ${name} ${brand}`} type="email" value={draftEmail} maxLength={320} placeholder="name@example.com" onChange={(event) => setDraftEmail(event.target.value)}/></span>
            <span className="heading-buttons"><button className="primary-button small-button" disabled={busy}>Save</button><button type="button" className="ghost-button small-button" onClick={() => setEditingId(null)}>Cancel</button></span>
          </form> : <div className="sign-ins-row" role="row">
            <span role="cell"><BrandMark platform={account.platform} small/> {name}{onSaveAccount && <button type="button" className="icon-button" aria-label={`Edit ${name} ${brand} login`} title="Edit username & email" disabled={busy} onClick={() => startEdit(account)}><Pencil size={13}/></button>}</span>
            <span role="cell"><CopyText text={account.handle ? account.handle : ''} label={`username for ${name} ${brand}`}/></span>
            <span role="cell"><CopyText text={account.signupEmail ?? ''} label={`email for ${name} ${brand}`}/></span>
            <span role="cell"><PasswordCell account={account}/></span>
          </div>}
        </Fragment>;
      })}
    </div>}
  </section>;
}
