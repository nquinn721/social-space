import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrandPicture from './BrandPicture';
import * as pictures from './brandImageService';
import type { Account, Brand } from './model';

vi.mock('./brandImageService', async (original) => ({ ...(await original<typeof import('./brandImageService')>()),
  generatePictures: vi.fn(), keepSquare: vi.fn(), keepFile: vi.fn(), brandImagePreview: vi.fn() }));
vi.mock('./profileService', async (original) => ({ ...(await original<typeof import('./profileService')>()), chooseImageFile: vi.fn() }));

const brand: Brand = { id: 'b1', name: 'Bunnies', notes: '' };
const account = (platform: Account['platform'], extra: Partial<Account> = {}): Account => ({ id: `a-${platform}`, platform, label: 'Bunnies', handle: 'bunnies', status: 'active', notes: '', brandId: 'b1', signupEmail: 'me@example.com', ...extra });

beforeEach(() => {
  vi.resetAllMocks();
  let made = 0;
  vi.mocked(pictures.generatePictures).mockImplementation(async ({ count = 1 }) => Array.from({ length: count }, () => { made += 1; return { path: `C:\\pics\\grok-${made}.png`, preview: `data:image/png;base64,${made}` }; }));
  vi.mocked(pictures.keepSquare).mockImplementation(async (preview) => `square-of-${preview.slice(-1)}.jpg`);
  vi.mocked(pictures.brandImagePreview).mockImplementation(async (file) => `data:image/jpeg;base64,${file}`);
});
afterEach(cleanup);

describe('brand picture', () => {
  it('makes four takes with Grok and keeps the chosen one as the brand picture', async () => {
    const onSaveImage = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<BrandPicture brand={brand} accounts={[account('instagram')]} busy={false} onSaveImage={onSaveImage}/>);
    await user.click(screen.getByRole('button', { name: /Generate with Grok/ }));
    await user.click(await screen.findByRole('button', { name: /Make 4 takes/ }));
    expect(await screen.findAllByRole('button', { name: /^Take \d$/ })).toHaveLength(4);
    expect(vi.mocked(pictures.generatePictures).mock.calls[0][0]).toMatchObject({ count: 4, aspect: '1:1' });
    expect(vi.mocked(pictures.generatePictures).mock.calls[0][0].prompt).toContain('Bunnies');
    await user.click(screen.getByRole('button', { name: 'Take 2' }));
    await user.click(screen.getByRole('button', { name: /Use this picture/ }));
    await waitFor(() => expect(onSaveImage).toHaveBeenCalled());
    expect(pictures.keepSquare).toHaveBeenCalledWith('data:image/png;base64,3');
    expect(onSaveImage.mock.calls[0][0]).toMatchObject({ file: 'square-of-3.jpg' });
  });

  it('adopts a legacy account picture as the brand picture', async () => {
    vi.mocked(pictures.keepFile).mockResolvedValue('adopted.jpg');
    const onSaveImage = vi.fn().mockResolvedValue(true);
    render(<BrandPicture brand={brand} accounts={[account('tiktok', { imagePath: 'C:\\pics\\profile-1.jpg' })]} busy={false} onSaveImage={onSaveImage}/>);
    await waitFor(() => expect(onSaveImage).toHaveBeenCalledWith({ file: 'adopted.jpg' }, expect.any(String)));
    expect(pictures.keepFile).toHaveBeenCalledWith('C:\\pics\\profile-1.jpg');
  });

  it('points to Video sources when there is no xAI key yet', async () => {
    vi.mocked(pictures.generatePictures).mockRejectedValue(new Error('Add your xAI key under Settings > Video sources (Grok Imagine). The assistant and picture maker use the same key.'));
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    render(<BrandPicture brand={brand} accounts={[]} busy={false} onSaveImage={vi.fn()} onNavigate={onNavigate}/>);
    await user.click(screen.getByRole('button', { name: /Generate with Grok/ }));
    await user.click(await screen.findByRole('button', { name: /Make 4 takes/ }));
    await user.click(await screen.findByRole('button', { name: 'Open Video sources' }));
    expect(onNavigate).toHaveBeenCalledWith('settings', 'grok');
  });
});

describe('picture sizes', () => {
  it('uses a profile\'s own picture before the brand\'s and sizes per social', () => {
    expect(pictures.pictureFileFor({ imageFile: 'own.jpg' }, { image: { file: 'brand.jpg' } })).toBe('own.jpg');
    expect(pictures.pictureFileFor({}, { image: { file: 'brand.jpg' } })).toBe('brand.jpg');
    expect(pictures.pictureFileFor({}, undefined)).toBeUndefined();
    expect(pictures.PROFILE_SIZES).toEqual({ instagram: 1024, tiktok: 720, youtube: 800, x: 400, facebook: 720 });
    expect(pictures.dataUrlBytes('data:image/jpeg;base64,AAAA')).toBe(3);
    expect(pictures.bannerPrompt('Bunnies', '')).toMatch(/No text/);
  });
});
