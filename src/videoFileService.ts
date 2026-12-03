import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';

const DESKTOP_ONLY = 'Open the desktop app to watch videos saved on this PC.';
function desktopOnly() { if (!isTauri()) throw new Error(DESKTOP_ONLY); }

/** True for a video saved on this PC (not a web link). */
export function isLocalVideo(path: string) { return /^[a-z]:[\\/]|^\\\\[^\\]/i.test(path.trim()); }
/** Lets the app play a video file from this PC and returns a URL for a <video> element. */
export async function videoPreviewUrl(path: string): Promise<string> { desktopOnly(); return convertFileSrc(await invoke<string>('preview_video_file', { path })); }
/** Lets the app load a local audio track and returns a URL for an <audio> element. */
export async function audioPreviewUrl(path: string): Promise<string> { desktopOnly(); return convertFileSrc(await invoke<string>('preview_audio_file', { path })); }
/** Opens the video in the PC's default player. */
export async function openVideoFile(path: string): Promise<void> { desktopOnly(); return invoke('open_video_file', { path, reveal: false }); }
/** Shows the video selected in File Explorer. */
export async function showVideoInFolder(path: string): Promise<void> { desktopOnly(); return invoke('open_video_file', { path, reveal: true }); }
/** Saves a video made with the text editor into the brand's category folder and returns its path. */
export async function saveEditedVideo(bytes: Uint8Array, video: { brand: string; category: string; title: string; ext: string }): Promise<string> {
  desktopOnly();
  return invoke<string>('save_edited_video', bytes, { headers: { 'x-video': encodeURIComponent(JSON.stringify(video)) } });
}
/** Asks for a video file on this PC; null when nothing was picked. */
export async function chooseVideoFile(): Promise<string | null> { desktopOnly(); return invoke<string | null>('choose_video_file'); }
/** Asks for one or more video files on this PC (for the Inspirationals clip pool). */
export async function chooseVideoFiles(): Promise<string[]> { desktopOnly(); return invoke<string[]>('choose_video_files'); }
/** Asks for one or more audio tracks on this PC (for rotating Inspirational background music). */
export async function chooseAudioFiles(): Promise<string[]> { desktopOnly(); return invoke<string[]>('choose_audio_files'); }
