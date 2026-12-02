import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Platform, Workspace } from './model';

function desktopOnly() { if (!isTauri()) throw new Error('Open the desktop app to use this.'); }

/** Opens a live social profile in the user's default browser. */
export async function openProfilePage(platform: Platform, handle: string): Promise<void> {
  desktopOnly(); return invoke('open_profile_page', { platform, handle });
}

/** Creates a strong password for the account in Windows Credential Manager if it has none. */
export async function ensureAccountPassword(accountId: string): Promise<void> { desktopOnly(); return invoke('ensure_account_password', { accountId }); }
export async function hasAccountPassword(accountId: string): Promise<boolean> { desktopOnly(); return invoke('has_account_password', { accountId }); }
export async function revealAccountPassword(accountId: string): Promise<string> { desktopOnly(); return invoke('reveal_account_password', { accountId }); }
export async function deleteAccountPassword(accountId: string): Promise<void> { desktopOnly(); return invoke('delete_account_password', { accountId }); }
export async function chooseImageFile(): Promise<string | null> { desktopOnly(); return invoke('choose_image_file'); }
export async function loadImagePreview(path: string): Promise<string> { desktopOnly(); return invoke('load_image_preview', { path }); }

/** Fired after a password is saved, so every place showing that account's password updates at once. */
export const PASSWORD_SAVED_EVENT = 'account-password-saved';
export async function setAccountPassword(accountId: string, password: string): Promise<void> {
  desktopOnly();
  await invoke('set_account_password', { accountId, password });
  window.dispatchEvent(new CustomEvent(PASSWORD_SAVED_EVENT, { detail: accountId }));
}
/** Calls back when a password is saved for this account anywhere in the app. */
export function onPasswordSaved(accountId: string, callback: () => void) {
  const listener = (event: Event) => { if ((event as CustomEvent<string>).detail === accountId) callback(); };
  window.addEventListener(PASSWORD_SAVED_EVENT, listener);
  return () => window.removeEventListener(PASSWORD_SAVED_EVENT, listener);
}
/** Saves every saved login and Ayrshare key as plain-text JSON; returns the file name, or null if cancelled. */
export async function exportAccountsJson(): Promise<string | null> { desktopOnly(); return invoke('export_accounts_json'); }
/** Saves an encrypted file with every username, email and password. Returns its name, or null if cancelled. */
export async function exportSignIns(passphrase: string): Promise<string | null> { desktopOnly(); return invoke('export_sign_ins', { passphrase }); }
export type RestoredSignIns = { workspace: Workspace; passwordsRestored: number; createdAt: number };
/** Restores passwords from a backup file and returns its saved workspace, or null if cancelled. */
export async function importSignIns(passphrase: string): Promise<RestoredSignIns | null> { desktopOnly(); return invoke('import_sign_ins', { passphrase }); }
