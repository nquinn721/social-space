import { useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, Loader2, Sparkles, Wand2, X as Close } from 'lucide-react';
import type { Account, Brand, BrandImage, View } from './model';
import { buildPrompt, buildRefinePrompt, pictureIdeaFor, STYLES, suggestStyle, type BrandContext, type ImageStyle } from './imageAiService';
import { brandImagePreview, generatePictures, keepFile, keepSquare, type Aspect, type GeneratedImage } from './brandImageService';
import { chooseImageFile } from './profileService';
import { AccountAvatar, errorText } from './ui';
import './imageStudio.css';
import './brandPicture.css';

const TAKES = 4;
const MAX_TAKES_KEPT = 12;

/** Shows a stored brand picture; empty while it hasn't arrived on this PC. */
export function useBrandPicture(file?: string) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    let live = true;
    setPreview('');
    if (file) brandImagePreview(file).then((value) => { if (live) setPreview(value); }).catch(() => undefined);
    return () => { live = false; };
  }, [file]);
  return preview;
}

/** The brand's picture when it has one, otherwise its lead profile's picture or initial. */
export function BrandAvatar({ brand, lead }: { brand: Brand; lead?: Account }) {
  const preview = useBrandPicture(brand.image?.file);
  return preview ? <span className="avatar lg" aria-hidden="true"><img src={preview} alt=""/></span> : <AccountAvatar account={lead} name={brand.name} size="lg"/>;
}

/**
 * Makes pictures with Grok Imagine: describe, generate four takes, pick one, refine it, use it.
 * Uses the xAI key of the Grok video source.
 */
export function PictureStudio({ title, aspect, initial, context, style: startStyle = context ? suggestStyle(context) : 'logo', busy, onUse, onClose, onNeedKey }: { title: string; aspect: Aspect; initial: string; context?: BrandContext; style?: ImageStyle; busy: boolean; onUse: (preview: string, prompt: string) => Promise<void>; onClose: () => void; onNeedKey?: () => void }) {
  const [description, setDescription] = useState(initial);
  const [style, setStyle] = useState<ImageStyle>(startStyle);
  const [refinement, setRefinement] = useState('');
  const [takes, setTakes] = useState<(GeneratedImage & { prompt: string })[]>([]);
  const [selected, setSelected] = useState(0);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const current = takes[selected];
  const wide = aspect === '16:9';
  const blocked = Boolean(working) || busy;
  useEffect(() => { panel.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, []);

  async function run(label: string, action: () => Promise<void>) {
    if (working) return;
    setWorking(label); setError('');
    try { await action(); } catch (reason) { setError(errorText(reason)); } finally { setWorking(''); }
  }
  const promptFor = () => wide ? description.trim() : buildPrompt(description, style, [], context);
  const generate = () => run(`Making ${TAKES} takes with Grok, about 10 to 30 seconds…`, async () => {
    const prompt = promptFor();
    const made = await generatePictures({ prompt, count: TAKES, aspect });
    setTakes((list) => [...made.map((image) => ({ ...image, prompt })), ...list].slice(0, MAX_TAKES_KEPT));
    setSelected(0);
  });
  const refine = () => run('Refining with Grok, about 10 to 20 seconds…', async () => {
    if (!current) return;
    const prompt = wide ? `Keep this banner the same, but ${refinement.trim()}. No text, no watermark.` : buildRefinePrompt(refinement, style, context);
    const made = await generatePictures({ prompt, count: 1, aspect, sourcePath: current.path });
    setTakes((list) => [...made.map((image) => ({ ...image, prompt })), ...list].slice(0, MAX_TAKES_KEPT));
    setSelected(0); setRefinement('');
  });
  const use = () => run('Saving…', async () => { if (current) await onUse(current.preview, current.prompt); });

  return <section ref={panel} className={`image-studio picture-studio ${wide ? 'wide' : ''}`} aria-label={title}>
    <header className="studio-head">
      <h4><Sparkles size={15}/> {title}</h4>
      <span className="studio-sub">Grok Imagine from xAI makes {TAKES} takes to pick from.</span>
      <button type="button" className="icon-button" aria-label="Close picture maker" disabled={Boolean(working)} onClick={onClose}><Close size={16}/></button>
    </header>
    <div className="studio-controls">
      <label htmlFor={`studio-${aspect}`}>Describe the picture</label>
      <textarea id={`studio-${aspect}`} rows={3} maxLength={600} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="e.g. cute cartoon bunny face, pastel colors"/>
      {!wide && <div className="studio-options"><div className="segmented" role="group" aria-label="Style">{STYLES.map((item) => <button key={item.id} type="button" aria-pressed={style === item.id} onClick={() => setStyle(item.id)}>{item.label}</button>)}</div></div>}
      <div className="studio-actions"><button type="button" className="primary-button" disabled={blocked || !description.trim()} onClick={() => void generate()}><Wand2 size={15}/> {takes.length ? `Make ${TAKES} more` : `Make ${TAKES} takes`}</button></div>
    </div>
    {takes.length > 0 && <div className="takes" role="group" aria-label="Takes">{takes.map((take, index) => <button key={take.path} type="button" className={index === selected ? 'selected' : ''} aria-label={`Take ${takes.length - index}`} aria-pressed={index === selected} onClick={() => setSelected(index)}><img src={take.preview} alt=""/></button>)}</div>}
    {current && <div className="take-actions">
      <button type="button" className="primary-button" disabled={blocked} onClick={() => void use()}><Check size={15}/> Use this {wide ? 'banner' : 'picture'}</button>
      <div className="idea-row"><label htmlFor={`refine-${aspect}`} className="sr-only">Change this take</label><input id={`refine-${aspect}`} maxLength={300} value={refinement} onChange={(event) => setRefinement(event.target.value)} placeholder="Change it: e.g. warmer colors, add a bow" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (refinement.trim() && !blocked) void refine(); } }}/>
        <button type="button" className="outline-button" disabled={blocked || !refinement.trim()} onClick={() => void refine()}><Sparkles size={14}/> Refine</button></div>
    </div>}
    {working && <p className="studio-working" role="status"><Loader2 size={14} className="spin"/> {working}</p>}
    {error && <div className="error-message" role="alert">{error}{onNeedKey && /xAI key/.test(error) && <> <button type="button" className="ghost-button small-button" onClick={onNeedKey}>Open Video sources</button></>}</div>}
  </section>;
}

function Round({ file, name, size = 56 }: { file?: string; name: string; size?: number }) {
  const preview = useBrandPicture(file);
  return <span className="picture-round" style={{ width: size, height: size }} aria-hidden="true">{preview ? <img src={preview} alt=""/> : file ? <Loader2 size={14} className="spin"/> : name.trim().charAt(0).toUpperCase() || '?'}</span>;
}

type Props = {
  brand: Brand;
  accounts: Account[];
  busy: boolean;
  onSaveImage: (image: BrandImage | undefined, message: string) => Promise<unknown>;
  onNavigate?: (view: View, section?: string) => void;
};

/** Compact brand picture card for Social Space's brand cards and header (upload or generate with Grok). */
export default function BrandPicture({ brand, accounts, busy, onSaveImage, onNavigate }: Props) {
  const [studioOpen, setStudioOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const image = brand.image;
  const blocked = busy || working;
  const lead = accounts.find((account) => account.bio?.trim()) ?? accounts[0];
  const context: BrandContext = { name: brand.name, displayName: lead?.displayName, handle: lead?.handle, bio: lead?.bio, notes: brand.notes };
  const startIdea = pictureIdeaFor({ ...context, displayName: undefined }) || brand.name;

  async function run(action: () => Promise<void>) {
    if (working) return;
    setWorking(true); setError(''); setNote('');
    try { await action(); } catch (reason) { setError(errorText(reason)); } finally { setWorking(false); }
  }
  const adopted = useRef('');
  useEffect(() => {
    const legacy = accounts.find((account) => account.imagePath)?.imagePath;
    if (image?.file || !legacy || adopted.current === brand.id) return;
    adopted.current = brand.id;
    void keepFile(legacy).then((file) => onSaveImage({ file }, `${brand.name}'s picture is saved.`)).catch(() => undefined);
  }, [brand.id, image?.file]);

  const useSquare = async (preview: string, prompt: string) => {
    const file = await keepSquare(preview);
    await onSaveImage({ ...image, file, prompt }, `New picture for ${brand.name}.`);
    setStudioOpen(false);
  };
  const choose = () => run(async () => {
    const path = await chooseImageFile();
    if (!path) return;
    const file = await keepFile(path);
    await onSaveImage({ ...image, file }, `New picture for ${brand.name}.`);
  });
  const needKey = onNavigate ? () => onNavigate('settings', 'grok') : undefined;

  return <section className="card brand-picture" aria-labelledby="brand-picture-title">
    <div className="brand-picture-head">
      <Round file={image?.file} name={brand.name} size={72}/>
      <div className="brand-picture-text">
        <h3 id="brand-picture-title">Brand picture</h3>
        <p>Shown on {brand.name}&apos;s card and header in Social Space.</p>
        <div className="heading-buttons">
          <button type="button" className="outline-button small-button" disabled={blocked} aria-expanded={studioOpen} onClick={() => setStudioOpen((open) => !open)}><Wand2 size={14}/> {image?.file ? 'Make a new one' : 'Generate with Grok'}</button>
          <button type="button" className="ghost-button small-button" disabled={blocked} onClick={() => void choose()}><ImagePlus size={14}/> Choose a file</button>
        </div>
      </div>
    </div>
    {studioOpen && <PictureStudio key="brand" title={`Picture for ${brand.name}`} aspect="1:1" initial={startIdea} context={context} busy={blocked} onUse={useSquare} onClose={() => setStudioOpen(false)} onNeedKey={needKey}/>}
    {working && <p className="studio-working" role="status"><Loader2 size={14} className="spin"/> Working…</p>}
    {note && <p className="success-message" role="status">{note}</p>}
    {error && <div className="error-message" role="alert">{error}</div>}
  </section>;
}
