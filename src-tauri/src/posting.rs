//! Clean per-brand Ayrshare linking window (one isolated cookie folder per brand, no autofill)
//! and opening a live social profile in the default browser.

use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};

use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::Platform;

static NEXT: AtomicU64 = AtomicU64::new(1);

/// One cookie folder per brand, so each brand's Ayrshare linking window stays separate.
fn profile_dir(app: &AppHandle, brand_id: &str) -> Result<PathBuf, String> {
    let safe: String = brand_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(64)
        .collect();
    if safe.is_empty() {
        return Err("Choose a brand.".into());
    }
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Could not find the app's data folder.")?;
    Ok(base.join("posting").join(safe))
}

fn build_link_window(
    app: &AppHandle,
    url: url::Url,
    dir: PathBuf,
    brand: String,
    features: Option<NewWindowFeatures>,
) -> Result<WebviewWindow, String> {
    let label = format!("link-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let popup_app = app.clone();
    let popup_dir = dir.clone();
    let popup_brand = brand.clone();
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title(format!("Social Space · Link {brand}'s socials"))
        .inner_size(1200.0, 860.0)
        .data_directory(dir)
        // Keep WebView2 from autofilling another brand's cached login across prompts.
        .general_autofill_enabled(false)
        .on_navigation(|url| crate::browser::allowed_navigation(url, false))
        .on_new_window(move |url, features| {
            if !crate::browser::allowed_navigation(&url, false) {
                return NewWindowResponse::Deny;
            }
            let blank = "about:blank".parse().expect("valid blank URL");
            match build_link_window(&popup_app, blank, popup_dir.clone(), popup_brand.clone(), Some(features)) {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        });
    let builder = if let Some(features) = features {
        builder.window_features(features)
    } else {
        builder
    };
    builder
        .build()
        .map_err(|_| "Could not open the brand linking window.".into())
}

/// Opens Ayrshare's linking page in a clean isolated window for this brand (no login autofill).
pub(crate) fn open_link_window(
    app: &AppHandle,
    brand_id: &str,
    brand: &str,
    url: url::Url,
) -> Result<(), String> {
    let dir = profile_dir(app, brand_id)?;
    std::fs::create_dir_all(&dir).map_err(|_| "Could not make the brand's browser folder.")?;
    let window = build_link_window(app, url, dir, brand.to_owned(), None)?;
    let _ = window.set_focus();
    Ok(())
}

/// A profile's public page on its social.
pub(crate) fn profile_url(platform: Platform, handle: &str) -> Option<String> {
    let handle = handle.trim().trim_start_matches('@');
    let valid = !handle.is_empty()
        && handle.len() <= 100
        && handle
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !valid {
        return None;
    }
    Some(match platform {
        Platform::Tiktok => format!("https://www.tiktok.com/@{handle}"),
        Platform::Youtube => format!("https://www.youtube.com/@{handle}/videos"),
        Platform::X => format!("https://x.com/{handle}"),
        Platform::Instagram => format!("https://www.instagram.com/{handle}/"),
        Platform::Facebook => format!("https://www.facebook.com/{handle}"),
    })
}

/// Opens a live social profile in the user's default browser.
#[tauri::command]
pub async fn open_profile_page(platform: Platform, handle: String) -> Result<(), String> {
    let url = profile_url(platform, &handle)
        .ok_or("Add the profile's username first to open it.")?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "Could not open your browser.".to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err("Open the app on Windows to view profiles.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_windows_disable_webview_autofill() {
        let source = include_str!("posting.rs");
        let builder = source
            .split("fn build_link_window(")
            .nth(1)
            .unwrap()
            .split(".build()")
            .next()
            .unwrap();
        assert!(builder.contains(".general_autofill_enabled(false)"));
    }

    #[test]
    fn profile_urls_accept_only_safe_handles() {
        assert_eq!(profile_url(Platform::Tiktok, "@bunny_1").as_deref(), Some("https://www.tiktok.com/@bunny_1"));
        assert_eq!(profile_url(Platform::Youtube, "bunny").as_deref(), Some("https://www.youtube.com/@bunny/videos"));
        assert_eq!(profile_url(Platform::Instagram, "softwings25").as_deref(), Some("https://www.instagram.com/softwings25/"));
        assert_eq!(profile_url(Platform::X, "softwings").as_deref(), Some("https://x.com/softwings"));
        assert_eq!(profile_url(Platform::Facebook, "softwings").as_deref(), Some("https://www.facebook.com/softwings"));
        assert!(profile_url(Platform::Instagram, "").is_none());
        assert!(profile_url(Platform::Instagram, "../bad").is_none());
        assert!(profile_url(Platform::Instagram, "has space").is_none());
    }
}
