//! Watching library videos that live on this PC: an in-app preview, the default player, or File Explorer.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

const VIDEO_EXTENSIONS: [&str; 4] = ["mp4", "mov", "m4v", "webm"];
const AUDIO_EXTENSIONS: [&str; 5] = ["mp3", "wav", "m4a", "ogg", "aac"];

fn media_file(path: &str, extensions: &[&str], wrong_kind: &str, missing: &str) -> Result<PathBuf, String> {
    let path = Path::new(path.trim());
    let matches = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| extensions.contains(&ext.to_ascii_lowercase().as_str()));
    if !path.is_absolute() || !matches {
        return Err(wrong_kind.into());
    }
    let path = path.canonicalize().map_err(|_| missing.to_string())?;
    if !path.is_file() {
        return Err(missing.into());
    }
    Ok(plain_path(&path))
}

/// Accepts only an existing, absolute path to a video file, so these commands can't open anything else.
pub(crate) fn video_file(path: &str) -> Result<PathBuf, String> {
    media_file(path, &VIDEO_EXTENSIONS, "This isn't a video file on this PC.", "The video file was moved or deleted.")
}

/// Accepts only an existing, absolute path to a supported audio track on this PC.
pub(crate) fn audio_file(path: &str) -> Result<PathBuf, String> {
    media_file(path, &AUDIO_EXTENSIONS, "This isn't a supported audio file on this PC.", "The audio file was moved or deleted.")
}

/// Drops the `\\?\` prefix `canonicalize` adds on Windows. The webview asks for `C:\...`, so the
/// path allowed for playback must be written the same way or the file is refused.
fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

/// Lets the app window play this one video file, and returns the path to load.
#[tauri::command]
pub fn preview_video_file(app: AppHandle, path: String) -> Result<String, String> {
    let path = video_file(&path)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|_| "Could not open the video for playback.".to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Lets the app window load one local audio track for Inspirational rendering and preview.
#[tauri::command]
pub fn preview_audio_file(app: AppHandle, path: String) -> Result<String, String> {
    let path = audio_file(&path)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|_| "Could not open the audio track.".to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Opens the video in the default player, or selects it in File Explorer when `reveal` is true.
#[tauri::command]
pub fn open_video_file(path: String, reveal: bool) -> Result<(), String> {
    let path = video_file(&path)?;
    let mut command = std::process::Command::new("explorer.exe");
    if reveal {
        command.arg(format!("/select,{}", path.display()));
    } else {
        command.arg(&path);
    }
    command.spawn().map(|_| ()).map_err(|_| "Could not open File Explorer.".to_string())
}

/// Largest edited video the app saves. Short social clips are a few MB; this only stops a runaway recording.
const MAX_EDITED_BYTES: usize = 1024 * 1024 * 1024;

#[derive(serde::Deserialize)]
struct EditedVideo {
    brand: String,
    category: String,
    title: String,
    ext: String,
}

/// Reads the `x-video` header: the brand, category, title and file type, as URI-encoded JSON.
fn edited_video_meta(header: Option<&str>) -> Result<EditedVideo, String> {
    let raw = header.ok_or("The video's details are missing.")?;
    let decoded = url::form_urlencoded::parse(format!("v={raw}").as_bytes())
        .next()
        .map(|(_, value)| value.into_owned())
        .ok_or("The video's details could not be read.")?;
    let meta: EditedVideo = serde_json::from_str(&decoded).map_err(|_| "The video's details could not be read.".to_string())?;
    if !matches!(meta.ext.as_str(), "mp4" | "webm") {
        return Err("Only MP4 and WebM videos can be saved.".into());
    }
    Ok(meta)
}

/// `dir/name.ext`, or `dir/name (2).ext` and so on when that file already exists.
fn unique_file(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let mut path = dir.join(format!("{name}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{name} ({n}).{ext}"));
        n += 1;
    }
    path
}

/// Locates `ffmpeg` on PATH or in standard Windows package folders (WinGet, Chocolatey, C:\ffmpeg).
fn find_ffmpeg() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(exe);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let winget = PathBuf::from(local).join("Microsoft").join("WinGet").join("Links").join("ffmpeg.exe");
            if winget.is_file() {
                return Some(winget);
            }
        }
        for fallback in [r"C:\ProgramData\chocolatey\bin\ffmpeg.exe", r"C:\ffmpeg\bin\ffmpeg.exe"] {
            let path = PathBuf::from(fallback);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// Re-encodes a MediaRecorder recording to constant 30 fps H.264 (`yuv420p`, `+faststart`) MP4 so
/// TikTok (which strictly requires 23-60 fps CFR), Instagram Reels, YouTube Shorts and Facebook accept it.
fn normalize_video_with_ffmpeg(ffmpeg: &Path, input: &Path, output: &Path) -> Result<(), String> {
    let mut command = std::process::Command::new(ffmpeg);
    command
        .args(["-y", "-v", "error", "-i"])
        .arg(input)
        .args([
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,fps=30,format=yuv420p",
            "-fps_mode", "cfr",
            "-r", "30",
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-color_range", "tv",
            "-c:a", "aac",
            "-b:a", "160k",
            "-ar", "48000",
            "-movflags", "+faststart",
        ])
        .arg(output);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let status = command.status().map_err(|e| format!("Could not run ffmpeg: {e}"))?;
    if !status.success() {
        return Err("ffmpeg could not normalize the recorded video.".into());
    }
    let len = std::fs::metadata(output).map(|m| m.len()).unwrap_or(0);
    if len == 0 {
        return Err("ffmpeg wrote an empty video file.".into());
    }
    Ok(())
}

/// Writes recorded bytes into `dir`, normalizing to constant 30 fps MP4 whenever `ffmpeg` is available.
/// Falls back to saving the raw bytes cleanly if `ffmpeg` is missing or declines the input.
fn finalize_edited_video(dir: &Path, safe_title: &str, ext: &str, bytes: &[u8], ffmpeg: Option<&Path>) -> Result<PathBuf, String> {
    let raw_target = unique_file(dir, safe_title, ext);
    let raw_part = raw_target.with_extension(format!("raw.{ext}"));
    std::fs::write(&raw_part, bytes).map_err(|e| format!("Could not save the video: {e}"))?;

    if let Some(ffmpeg_bin) = ffmpeg {
        let mp4_target = unique_file(dir, safe_title, "mp4");
        let norm_part = mp4_target.with_extension("norm.mp4");
        if normalize_video_with_ffmpeg(ffmpeg_bin, &raw_part, &norm_part).is_ok() {
            let _ = std::fs::remove_file(&raw_part);
            if let Err(e) = std::fs::rename(&norm_part, &mp4_target) {
                let _ = std::fs::remove_file(&norm_part);
                return Err(format!("Could not save the video: {e}"));
            }
            return Ok(mp4_target);
        }
        let _ = std::fs::remove_file(&norm_part);
    }

    if let Err(e) = std::fs::rename(&raw_part, &raw_target) {
        let _ = std::fs::remove_file(&raw_part);
        return Err(format!("Could not save the video: {e}"));
    }
    Ok(raw_target)
}

/// Saves a video recorded by the text editor into `Videos\SocialSpace\<brand>\<category>` and returns its path.
/// The body is the file's bytes; the `x-video` header names the brand, category, title and type.
#[tauri::command]
pub fn save_edited_video(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let meta = edited_video_meta(request.headers().get("x-video").and_then(|value| value.to_str().ok()))?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The video arrived in the wrong form.".into());
    };
    if bytes.is_empty() {
        return Err("The recorded video is empty.".into());
    }
    if bytes.len() > MAX_EDITED_BYTES {
        return Err("The video is too large to save.".into());
    }
    let dir = app
        .path()
        .video_dir()
        .map_err(|_| "Could not find your Videos folder.".to_string())?
        .join("SocialSpace")
        .join(crate::video_gen::safe_name(&meta.brand, "Brand"))
        .join(crate::video_gen::safe_name(&meta.category, "Category"));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let safe_title = crate::video_gen::safe_name(&meta.title, "Video with text");
    let ffmpeg = find_ffmpeg();
    let path = finalize_edited_video(&dir, &safe_title, &meta.ext, bytes, ffmpeg.as_deref())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Lets you pick a video file on this PC for the library.
#[tauri::command]
pub async fn choose_video_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("Choose a video")
            .add_filter("Video", &["mp4", "mov", "m4v", "webm"])
            .pick_file()
            .map(|path| {
                path.to_str()
                    .map(str::to_owned)
                    .ok_or_else(|| "The selected path is not valid Unicode.".to_string())
            })
            .transpose()
    })
    .await
    .map_err(|_| "Could not open the video picker.".to_string())?
}

/// Lets you pick one or more video files on this PC (for the Inspirationals clip pool).
#[tauri::command]
pub async fn choose_video_files() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(paths) = rfd::FileDialog::new()
            .set_title("Choose base videos")
            .add_filter("Video", &["mp4", "mov", "m4v", "webm"])
            .pick_files()
        else {
            return Ok(Vec::new());
        };
        paths
            .into_iter()
            .map(|path| {
                path.to_str()
                    .map(str::to_owned)
                    .ok_or_else(|| "A selected path is not valid Unicode.".to_string())
            })
            .collect()
    })
    .await
    .map_err(|_| "Could not open the video picker.".to_string())?
}

/// Lets you pick one or more audio tracks on this PC (for rotating Inspirational background music).
#[tauri::command]
pub async fn choose_audio_files() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(paths) = rfd::FileDialog::new()
            .set_title("Choose background music tracks")
            .add_filter("Audio", &["mp3", "wav", "m4a", "ogg", "aac"])
            .pick_files()
        else {
            return Ok(Vec::new());
        };
        paths
            .into_iter()
            .map(|path| {
                path.to_str()
                    .map(str::to_owned)
                    .ok_or_else(|| "A selected path is not valid Unicode.".to_string())
            })
            .collect()
    })
    .await
    .map_err(|_| "Could not open the audio picker.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_existing_absolute_video_files_are_accepted() {
        let dir = std::env::temp_dir().join(format!("socialspace-video-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let clip = dir.join("clip.MP4");
        let script = dir.join("run.bat");
        std::fs::write(&clip, b"x").unwrap();
        std::fs::write(&script, b"x").unwrap();
        let accepted = video_file(clip.to_str().unwrap()).unwrap();
        assert!(!accepted.to_string_lossy().starts_with(r"\\?\"), "{}", accepted.display());
        assert!(video_file(script.to_str().unwrap()).is_err());
        assert!(video_file("clip.mp4").is_err());
        assert!(video_file(dir.join("missing.mp4").to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_existing_absolute_audio_files_are_accepted() {
        let dir = std::env::temp_dir().join(format!("socialspace-audio-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let track = dir.join("calm.MP3");
        let clip = dir.join("clip.mp4");
        std::fs::write(&track, b"x").unwrap();
        std::fs::write(&clip, b"x").unwrap();
        let accepted = audio_file(track.to_str().unwrap()).unwrap();
        assert!(!accepted.to_string_lossy().starts_with(r"\\?\"), "{}", accepted.display());
        assert!(audio_file(clip.to_str().unwrap()).is_err());
        assert!(audio_file("calm.mp3").is_err());
        assert!(audio_file(dir.join("missing.mp3").to_str().unwrap()).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn edited_video_meta_reads_encoded_json_and_only_video_types() {
        let meta = edited_video_meta(Some("%7B%22brand%22%3A%22Bunny%20%26%20Co%22%2C%22category%22%3A%22Quotes%2B%22%2C%22title%22%3A%22Hop%20%E2%9C%A8%22%2C%22ext%22%3A%22mp4%22%7D")).unwrap();
        assert_eq!(meta.brand, "Bunny & Co");
        assert_eq!(meta.category, "Quotes+");
        assert_eq!(meta.title, "Hop \u{2728}");
        assert!(edited_video_meta(Some("%7B%22brand%22%3A%22a%22%2C%22category%22%3A%22b%22%2C%22title%22%3A%22c%22%2C%22ext%22%3A%22bat%22%7D")).is_err());
        assert!(edited_video_meta(None).is_err());
    }

    #[test]
    fn unique_file_numbers_existing_names() {
        let dir = std::env::temp_dir().join(format!("socialspace-unique-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(unique_file(&dir, "a", "mp4"), dir.join("a.mp4"));
        std::fs::write(dir.join("a.mp4"), b"x").unwrap();
        assert_eq!(unique_file(&dir, "a", "mp4"), dir.join("a (2).mp4"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plain_path_drops_the_verbatim_prefix() {
        assert_eq!(plain_path(Path::new(r"\\?\C:\Videos\a.mp4")), PathBuf::from(r"C:\Videos\a.mp4"));
        assert_eq!(plain_path(Path::new(r"\\?\UNC\server\share\a.mp4")), PathBuf::from(r"\\server\share\a.mp4"));
        assert_eq!(plain_path(Path::new(r"C:\a.mp4")), PathBuf::from(r"C:\a.mp4"));
    }

    #[test]
    fn finalize_edited_video_falls_back_cleanly_without_or_on_failed_ffmpeg() {
        let dir = tempfile::tempdir().unwrap();
        let saved = finalize_edited_video(dir.path(), "Clip", "mp4", b"raw-bytes", None).unwrap();
        assert_eq!(saved, dir.path().join("Clip.mp4"));
        assert_eq!(std::fs::read(&saved).unwrap(), b"raw-bytes");

        // Even when ffmpeg exists, invalid bytes fall back cleanly without leaving temp files behind.
        let fallback = finalize_edited_video(dir.path(), "Bad", "webm", b"not-a-real-video", find_ffmpeg().as_deref()).unwrap();
        assert_eq!(fallback, dir.path().join("Bad.webm"));
        assert_eq!(std::fs::read(&fallback).unwrap(), b"not-a-real-video");
        let entries: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert!(!entries.iter().any(|name| name.contains(".raw.") || name.contains(".norm.")), "temp files left behind: {entries:?}");
    }

    #[test]
    fn finalize_edited_video_normalizes_low_fps_video_to_constant_30fps_mp4() {
        let Some(ffmpeg) = find_ffmpeg() else { return; };
        let dir = tempfile::tempdir().unwrap();
        let low_fps = dir.path().join("source_15fps.mp4");
        let status = std::process::Command::new(&ffmpeg)
            .args([
                "-y", "-v", "error",
                "-f", "lavfi", "-i", "color=c=blue:s=160x284:r=15:d=1",
                "-c:v", "libx264", "-pix_fmt", "yuv420p",
            ])
            .arg(&low_fps)
            .status()
            .unwrap();
        assert!(status.success(), "could not synthesize 15fps fixture");
        let raw_bytes = std::fs::read(&low_fps).unwrap();
        let out_dir = dir.path().join("out");
        std::fs::create_dir_all(&out_dir).unwrap();

        let saved = finalize_edited_video(&out_dir, "Normalized", "webm", &raw_bytes, Some(&ffmpeg)).unwrap();
        assert_eq!(saved.extension().and_then(|e| e.to_str()), Some("mp4"));
        assert!(std::fs::metadata(&saved).unwrap().len() > 0);

        let ffprobe = ffmpeg.with_file_name(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" });
        if ffprobe.is_file() {
            let output = std::process::Command::new(&ffprobe)
                .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,avg_frame_rate,pix_fmt", "-of", "default=nw=1"])
                .arg(&saved)
                .output()
                .unwrap();
            let text = String::from_utf8_lossy(&output.stdout);
            assert!(text.contains("pix_fmt=yuv420p"), "expected yuv420p, got:\n{text}");
            assert!(text.contains("r_frame_rate=30/1"), "expected 30/1 r_frame_rate, got:\n{text}");
            assert!(text.contains("avg_frame_rate=30/1"), "expected 30/1 avg_frame_rate, got:\n{text}");
        }
    }
}
