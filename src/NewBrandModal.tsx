import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, UserPlus, X as Close } from 'lucide-react';
import { newBrand } from './brands';
import type { Brand } from './model';
import { useAyrshare } from './useAyrshare';
import { errorText } from './ui';

type Props = {
  busy: boolean;
  onSaveBrand: (brand: Brand) => Promise<boolean | undefined>;
  onCreated: (brand: Brand, note?: string) => void;
  onClose: () => void;
};

/** One-step modal to add a new brand (and create or attach its Ayrshare profile when connected). */
export default function NewBrandModal({ busy, onSaveBrand, onCreated, onClose }: Props) {
  const ayrshare = useAyrshare();
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [profileKey, setProfileKey] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const disabled = busy || working;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !disabled) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, onClose]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const clean = name.trim();
    if (!clean || disabled) return;
    setWorking(true); setError('');
    try {
      const brand: Brand = { ...newBrand(clean), notes: notes.trim() };
      const saved = await onSaveBrand(brand);
      if (saved === false) { setWorking(false); return; }
      const connected = Boolean(ayrshare.status?.connected && ayrshare.status.working !== false);
      let note: string | undefined;
      if (connected) {
        try {
          if (hasKey && profileKey.trim()) await ayrshare.adoptProfile(brand, profileKey.trim());
          else await ayrshare.createProfile(brand);
          note = `Created ${brand.name} with its Ayrshare profile. Link whichever socials you want next.`;
        } catch (reason) {
          note = `Created ${brand.name}, but Ayrshare could not set up its profile yet: ${errorText(reason)}`;
        }
      }
      onCreated(brand, note);
    } catch (reason) {
      setError(errorText(reason, 'Could not create the brand.'));
      setWorking(false);
    }
  }

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
    <section className="dialog new-brand-modal" role="dialog" aria-modal="true" aria-labelledby="new-brand-title">
      <header className="modal-head">
        <div>
          <h2 id="new-brand-title">New brand</h2>
          <p>Creates the brand and its Ayrshare profile. Link whichever socials you want on its Socials tab.</p>
        </div>
        <button type="button" className="icon-button" aria-label="Close" disabled={disabled} onClick={onClose}><Close size={18}/></button>
      </header>
      <form className="modal-body" onSubmit={(event) => void submit(event)}>
        <label htmlFor="new-brand-name">Brand name</label>
        <input id="new-brand-name" autoFocus required maxLength={120} value={name} disabled={disabled} onChange={(event) => setName(event.target.value)} placeholder="e.g. Massage With Mia"/>
        <label htmlFor="new-brand-notes">What it&apos;s about <span>optional, helps Grok write captions</span></label>
        <textarea id="new-brand-notes" rows={3} maxLength={1000} value={notes} disabled={disabled} onChange={(event) => setNotes(event.target.value)} placeholder="Niche, tone, audience…"/>
        <button type="button" className="text-button" disabled={disabled} onClick={() => setHasKey((value) => !value)}>
          {hasKey ? 'Create a new Ayrshare profile automatically' : 'Already have an Ayrshare profile key?'}
        </button>
        {hasKey && <>
          <label htmlFor="new-brand-key">Ayrshare profile key</label>
          <input id="new-brand-key" type="password" autoComplete="off" spellCheck={false} value={profileKey} disabled={disabled} onChange={(event) => setProfileKey(event.target.value)} placeholder="Paste the brand's Ayrshare profile key"/>
        </>}
        {error && <div className="error-message" role="alert">{error}</div>}
        <footer className="modal-foot">
          <button type="button" className="outline-button" disabled={disabled} onClick={onClose}>Cancel</button>
          <button className="primary-button" disabled={disabled || !name.trim()}>
            {working ? <Loader2 size={15} className="spin"/> : <UserPlus size={15}/>} {working ? 'Creating…' : 'Create brand'}
          </button>
        </footer>
      </form>
    </section>
  </div>;
}
