use std::{collections::{BTreeMap, HashSet}, fs, io::Write, path::Path, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
mod account_passwords;
mod ayrshare;
mod backup;
mod brand_images;
mod browser;
mod hub;
mod grok;
mod grok_ai;
mod kling;
mod posting;
mod review;
mod team_sync;
mod updater;
mod video_files;
mod video_gen;
mod video_sources;

const WORKSPACE_FILE: &str = "workspace.json";
const MAX_ACCOUNTS: usize = 200;
const MAX_FIELD_LENGTH: usize = 1_000;
const MAX_VIDEOS: usize = 20_000;
const MAX_CAPTION_LENGTH: usize = 4_000;
const MAX_SERIES: usize = 500;
/// A series holds its story bible and every episode's script, so it gets more room than one field.
const MAX_SERIES_BYTES: usize = 400_000;
/// Per-brand inspirational phrase banks can hold thousands of quotes plus clip/audio pools.
const MAX_INSPIRATIONAL_BYTES: usize = 2_000_000;
/// Keepsake "How we started" story (pinned video reference, date, and founder's note).
const MAX_ORIGIN_BYTES: usize = 50_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
struct Workspace {
    business_name: String,
    #[serde(default)]
    brands: Vec<Brand>,
    accounts: Vec<Account>,
    #[serde(default)]
    channels: Vec<Channel>,
    #[serde(default)]
    categories: Vec<VideoCategory>,
    #[serde(default)]
    videos: Vec<Video>,
    /// Stories told across several videos (story bible, characters with reference pictures,
    /// episodes), as the interface edits them. Only their id and brand are checked here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    series: Vec<serde_json::Value>,
    /// Per-brand inspirational phrase banks, base clip/music pools, and typography presets.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    inspirationals: Vec<serde_json::Value>,
    /// How posting through Ayrshare runs: whether the queue schedules by itself, times, days, and slot mix.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    posting: Option<serde_json::Value>,
    /// Keepsake "How we started" origin story (first inspirational video, date, and reminder note).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<serde_json::Value>,
}

/// A kind of video inside a brand, e.g. "Rabbit".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct VideoCategory {
    id: String,
    brand_id: String,
    name: String,
    /// The description and hashtags new posts of this category start from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    defaults: Option<serde_json::Value>,
}

/// One video of a category, posted to every social of its brand. `posted` lists the socials it is up on.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Video {
    id: String,
    brand_id: String,
    category_id: String,
    title: String,
    #[serde(default)]
    media_source: String,
    #[serde(default)]
    caption: String,
    #[serde(default)]
    posted: Vec<Platform>,
    #[serde(default)]
    created_at: u64,
    /// Set while an AI video source is still making this video; cleared once the file is saved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    generation: Option<Generation>,
    /// The post's hashtags, cover and per-social choices, as the interface edits them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    details: Option<serde_json::Value>,
    /// What the video was made from, kept so the assistant can describe it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prompt: Option<String>,
    /// Link to the live post on each social it was published to by the app.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    links: BTreeMap<String, String>,
    /// When it went up on each social (ms), for the post queue's limit of posts a day per account.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    posted_at: BTreeMap<String, u64>,
    /// The series this video is an episode of, and which episode (1 is the first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    series_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    episode: Option<u32>,
    /// For a video made with the text editor: the video without text and the texts, as the interface edits them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text_edit: Option<serde_json::Value>,
    /// Its Ayrshare post on each social: the post id, when it goes out, and its last known state.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    scheduled: BTreeMap<String, serde_json::Value>,
    /// The video's file uploaded to Ayrshare (its URL and when), so every social reuses one upload.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    media: Option<serde_json::Value>,
    /// Set on a video rendered from a brand's Inspirational phrase bank.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    inspirational_id: Option<String>,
    /// Source background clip path used to render this video, so the queue avoids back-to-back repeats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    base_clip: Option<String>,
    /// Optional manual ordering priority for the brand's waiting queue (lower goes first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    queue_order: Option<u32>,
}

/// An AI generation in progress for a library video.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Generation {
    source_id: String,
    source_name: String,
    provider: video_sources::VideoProvider,
    task_id: String,
    prompt: String,
    /// "working" or "failed".
    status: String,
    #[serde(default)]
    message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Channel {
    id: String,
    platform: Platform,
    name: String,
    handle: String,
    account_id: Option<String>,
    notes: String,
}

/// A brand or category that owns one profile per social.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Brand {
    id: String,
    name: String,
    #[serde(default)]
    notes: String,
    /// The brand's picture (and YouTube banner) used on every profile; see brand_images.rs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    image: Option<BrandImage>,
    /// The brand's Ayrshare profile (its reference and title; the profile key is in Credential Manager).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ayrshare: Option<serde_json::Value>,
}

/// Names of pictures in the brand pictures folder (`<sha256>.jpg`), not paths, so they sync.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct BrandImage {
    file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    banner: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Account {
    id: String,
    platform: Platform,
    label: String,
    handle: String,
    status: AccountStatus,
    notes: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    bio: String,
    #[serde(default)]
    website: String,
    #[serde(default)]
    signup_email: String,
    #[serde(default)]
    image_path: String,
    /// This social's own picture instead of the brand's (a brand pictures folder name).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    image_file: Option<String>,
    #[serde(default)]
    birthday: String,
    /// Older workspaces have none; the app assigns one by name when it loads them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    brand_id: Option<String>,
    /// The account's own ID on the social (e.g. the Instagram account ID), when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    platform_id: Option<String>,
    /// Channel keywords or tags for the profile (YouTube's channel keywords).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    keywords: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Platform {
    X,
    Instagram,
    Tiktok,
    Youtube,
    Facebook,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum AccountStatus {
    Planned,
    Active,
}

#[derive(Default)]
struct StorageLock(Mutex<()>);

/// Each series has a unique id, belongs to a brand, and stays a reasonable size; episode videos
/// point at a series that exists.
fn validate_series(workspace: &Workspace, brand_ids: &HashSet<&String>) -> Result<(), String> {
    if workspace.series.len() > MAX_SERIES {
        return Err("The workspace has too many series to save.".into());
    }
    let mut series_ids = HashSet::new();
    for series in &workspace.series {
        let id = series["id"].as_str().unwrap_or_default();
        let brand = series["brandId"].as_str().unwrap_or_default().to_string();
        if id.trim().is_empty() || id.len() > MAX_FIELD_LENGTH || !series_ids.insert(id) || !brand_ids.contains(&brand) {
            return Err("Each series needs a unique ID and a brand.".into());
        }
        if serde_json::to_vec(series).map(|bytes| bytes.len()).unwrap_or(usize::MAX) > MAX_SERIES_BYTES {
            return Err("A series is too long to save. Shorten its story or scripts.".into());
        }
    }
    for video in &workspace.videos {
        if video.series_id.as_deref().is_some_and(|id| !series_ids.contains(id)) {
            return Err("A video belongs to a series that does not exist.".into());
        }
    }
    Ok(())
}

/// Each brand has at most one inspirational configuration, tied to a real brand and within a size cap.
fn validate_inspirationals(workspace: &Workspace, brand_ids: &HashSet<&String>) -> Result<(), String> {
    if workspace.inspirationals.len() > MAX_ACCOUNTS {
        return Err("The workspace has too many inspirational banks to save.".into());
    }
    let mut seen = HashSet::new();
    for item in &workspace.inspirationals {
        let brand = item["brandId"].as_str().unwrap_or_default().to_string();
        if brand.trim().is_empty() || brand.len() > MAX_FIELD_LENGTH || !brand_ids.contains(&brand) || !seen.insert(brand) {
            return Err("Each inspirational bank needs a unique, existing brand.".into());
        }
        if serde_json::to_vec(item).map(|bytes| bytes.len()).unwrap_or(usize::MAX) > MAX_INSPIRATIONAL_BYTES {
            return Err("An inspirational bank is too large to save.".into());
        }
    }
    Ok(())
}

fn validate_workspace(workspace: &Workspace) -> Result<(), String> {
    if workspace.business_name.len() > MAX_FIELD_LENGTH || workspace.accounts.len() > MAX_ACCOUNTS || workspace.channels.len() > MAX_ACCOUNTS || workspace.brands.len() > MAX_ACCOUNTS {
        return Err("The workspace is too large to save.".into());
    }
    let mut brand_ids = HashSet::new();
    for brand in &workspace.brands {
        if brand.id.trim().is_empty() || brand.name.trim().is_empty() || !brand_ids.insert(&brand.id)
            || [&brand.id, &brand.name, &brand.notes].iter().any(|field| field.len() > MAX_FIELD_LENGTH) {
            return Err("Each brand needs a unique ID, a name, and fields under 1,000 bytes.".into());
        }
    }
    if workspace.accounts.iter().any(|account| account.brand_id.as_ref().is_some_and(|id| !brand_ids.contains(id))) {
        return Err("An account belongs to a brand that does not exist.".into());
    }
    if workspace.accounts.iter().any(|account| account.platform_id.as_ref().is_some_and(|id| id.len() > MAX_FIELD_LENGTH)) {
        return Err("An account's platform ID is too long to save.".into());
    }
    if workspace.categories.len() > MAX_ACCOUNTS * 10 || workspace.videos.len() > MAX_VIDEOS {
        return Err("The workspace has too many categories or videos to save.".into());
    }
    let mut category_ids = HashSet::new();
    for category in &workspace.categories {
        if category.id.trim().is_empty() || category.name.trim().is_empty() || !category_ids.insert(&category.id)
            || !brand_ids.contains(&category.brand_id)
            || [&category.id, &category.name].iter().any(|field| field.len() > MAX_FIELD_LENGTH) {
            return Err("Each category needs a unique ID, a name, and a brand.".into());
        }
    }
    let mut video_ids = HashSet::new();
    for video in &workspace.videos {
        if video.id.trim().is_empty() || !video_ids.insert(&video.id)
            || !workspace.categories.iter().any(|category| category.id == video.category_id && category.brand_id == video.brand_id)
            || [&video.id, &video.title, &video.media_source].iter().any(|field| field.len() > MAX_FIELD_LENGTH)
            || video.caption.len() > MAX_CAPTION_LENGTH
            || video.generation.as_ref().is_some_and(|g| !matches!(g.status.as_str(), "working" | "failed")
                || [&g.source_id, &g.source_name, &g.task_id, &g.message].iter().any(|field| field.len() > MAX_FIELD_LENGTH)
                || g.prompt.len() > MAX_CAPTION_LENGTH) {
            return Err("Each video needs a unique ID and a category of its brand.".into());
        }
    }
    validate_series(workspace, &brand_ids)?;
    validate_inspirationals(workspace, &brand_ids)?;
    if let Some(origin) = &workspace.origin {
        if serde_json::to_vec(origin).map(|bytes| bytes.len()).unwrap_or(usize::MAX) > MAX_ORIGIN_BYTES {
            return Err("The origin story note is too long to save.".into());
        }
    }
    let mut ids = HashSet::new();
    for account in &workspace.accounts {
        if account.id.trim().is_empty()
            || !ids.insert(&account.id)
            || [&account.id, &account.label, &account.handle, &account.notes, &account.display_name, &account.bio, &account.website, &account.signup_email, &account.image_path, &account.birthday]
                .iter()
                .any(|field| field.len() > MAX_FIELD_LENGTH)
        {
            return Err("Each account needs a unique ID and fields under 1,000 bytes.".into());
        }
    }
    let mut channel_ids = HashSet::new();
    for channel in &workspace.channels {
        if channel.id.trim().is_empty() || channel.name.trim().is_empty()
            || !channel_ids.insert(&channel.id)
            || [&channel.id, &channel.name, &channel.handle, &channel.notes].iter().any(|field| field.len() > MAX_FIELD_LENGTH)
            || channel.account_id.as_ref().is_some_and(|id| !workspace.accounts.iter().any(|account| &account.id == id && account.platform == channel.platform)) {
            return Err("Each channel needs a unique ID, a name, and a matching account if linked.".into());
        }
    }
    Ok(())
}

fn read_workspace(path: &Path) -> Result<Workspace, String> {
    match fs::read(path) {
        Ok(contents) => serde_json::from_slice(&contents)
            .map_err(|error| format!("Could not read workspace data: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Workspace::default()),
        Err(error) => Err(format!("Could not open workspace data: {error}")),
    }
}

fn write_workspace(path: &Path, workspace: &Workspace) -> Result<(), String> {
    validate_workspace(workspace)?;
    let parent = path.parent().ok_or("Invalid workspace path.")?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create workspace folder: {error}"))?;
    let contents = serde_json::to_vec_pretty(workspace)
        .map_err(|error| format!("Could not encode workspace data: {error}"))?;
    // Replace the old file only after the complete new version is on disk.
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not prepare workspace data: {error}"))?;
    temporary
        .write_all(&contents)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(|error| format!("Could not write workspace data: {error}"))?;
    temporary
        .persist(path)
        .map_err(|error| format!("Could not save workspace data: {}", error.error))?;
    Ok(())
}

fn workspace_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join(WORKSPACE_FILE))
        .map_err(|error| format!("Could not locate workspace folder: {error}"))
}

#[tauri::command]
fn load_workspace(
    app: tauri::AppHandle,
    lock: State<'_, StorageLock>,
) -> Result<Workspace, String> {
    let _guard = lock
        .0
        .lock()
        .map_err(|_| "Workspace storage is unavailable.")?;
    read_workspace(&workspace_path(&app)?)
}

#[tauri::command]
fn save_workspace(
    app: tauri::AppHandle,
    lock: State<'_, StorageLock>,
    workspace: Workspace,
) -> Result<Workspace, String> {
    let _guard = lock
        .0
        .lock()
        .map_err(|_| "Workspace storage is unavailable.")?;
    write_workspace(&workspace_path(&app)?, &workspace)?;
    Ok(workspace)
}

#[tauri::command]
async fn open_kling(app: tauri::AppHandle) -> Result<(), String> {
    browser::open_remote(&app, "https://klingai.com/", false)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `--version --json` and `--update check|apply|rollback --json` are for the Ava hub: answer on
    // stdout and exit, no window. `--hub` alone is a normal launch in managed mode (see hub.rs).
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Ok(exe) = std::env::current_exe() {
        hub::remove_aside(&exe);
    }
    if let Some(request) = updater::parse_cli(&args) {
        std::process::exit(updater::run_cli(request));
    }
    tauri::Builder::default()
        .manage(StorageLock::default())
        .manage(video_gen::GenerateLock::default())
        .manage(video_sources::SourcesLock::default())
        .invoke_handler(tauri::generate_handler![
            load_workspace,
            save_workspace,
            team_sync::team_sync_status,
            backup::export_accounts_json,
            team_sync::team_sync_enable,
            team_sync::team_sync_disable,
            team_sync::team_sync_fetch,
            team_sync::team_sync_push,
            review::claim_review_post,
            review::export_review_key,
            open_kling,
            video_sources::list_video_sources,
            video_sources::set_active_video_source,
            video_sources::open_video_provider_site,
            video_sources::add_video_source,
            video_sources::check_video_source,
            video_sources::rename_video_source,
            video_sources::remove_video_source,
            video_sources::open_video_provider_keys,
            video_gen::generate_video,
            video_gen::get_video,
            video_gen::open_video,
            video_gen::save_generated_video,
            video_files::preview_video_file,
            video_files::preview_audio_file,
            video_files::save_edited_video,
            video_files::open_video_file,
            ayrshare::ayrshare_status,
            ayrshare::ayrshare_save_key,
            ayrshare::ayrshare_disconnect,
            ayrshare::ayrshare_save_x_keys,
            ayrshare::ayrshare_remove_x_keys,
            ayrshare::ayrshare_create_profile,
            ayrshare::ayrshare_use_profile,
            ayrshare::ayrshare_forget_profile,
            ayrshare::ayrshare_brand_socials,
            ayrshare::ayrshare_open_linking,
            ayrshare::ayrshare_upload_video,
            ayrshare::ayrshare_post,
            ayrshare::ayrshare_history,
            ayrshare::ayrshare_delete_post,
            ayrshare::ayrshare_open_post,
            ayrshare::ayrshare_post_analytics,
            ayrshare::ayrshare_social_analytics,
            ayrshare::ayrshare_comments,
            ayrshare::ayrshare_reply_comment,
            ayrshare::ayrshare_usage,
            video_files::choose_video_file,
            video_files::choose_video_files,
            video_files::choose_audio_files,
            grok_ai::grok_models,
            grok_ai::grok_chat,
            grok_ai::generate_profile_image,
            grok_ai::generate_grok_images,
            brand_images::save_brand_image,
            brand_images::brand_image_path,
            brand_images::reveal_brand_image,
            brand_images::choose_image_file,
            brand_images::load_image_preview,
            posting::open_profile_page,
            account_passwords::ensure_account_password,
            account_passwords::has_account_password,
            account_passwords::set_account_password,
            account_passwords::ensure_shared_password,
            account_passwords::reveal_account_password,
            account_passwords::delete_account_password,
            backup::export_sign_ins,
            backup::import_sign_ins,
            updater::check_for_update,
            updater::prepare_update,
            updater::install_prepared_update,
            updater::restart_app,
            updater::update_progress,
            updater::take_update_result,
            hub::update_management,
            hub::request_hub_update,
            review::review_connection,
            review::connect_review,
            review::disconnect_review,
            review::list_reviewers,
            review::add_reviewer,
            review::remove_reviewer,
            review::list_review_posts,
            review::submit_for_review,
            review::record_review_result,
            review::open_review_site,
            review::publish_review_catalog,
            review::import_review_video
        ])
        .run(tauri::generate_context!())
        .expect("error while running Social Space");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn post_details_prompt_links_and_category_defaults_survive_saving() {
        let json = serde_json::json!({"businessName": "", "accounts": [], "categories": [{"id": "c", "brandId": "b", "name": "Rabbit", "defaults": {"caption": "Hi", "hashtags": ["#bunny"]}}],
            "videos": [{"id": "v", "brandId": "b", "categoryId": "c", "title": "Bunny", "details": {"hashtags": ["#bunny"], "shareToFeed": true, "coverMs": 1500}, "prompt": "a rabbit",
            "links": {"instagram": "https://www.instagram.com/reel/x/"}}]});
        let workspace: Workspace = serde_json::from_value(json).unwrap();
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["videos"][0]["details"]["coverMs"], 1500);
        assert_eq!(saved["videos"][0]["prompt"], "a rabbit");
        assert_eq!(saved["videos"][0]["links"]["instagram"], "https://www.instagram.com/reel/x/");
        assert_eq!(saved["categories"][0]["defaults"]["hashtags"][0], "#bunny");
    }

    fn account(id: &str) -> Account {
        Account {
            id: id.into(),
            platform: Platform::Instagram,
            label: "Main account".into(),
            handle: "example".into(),
            status: AccountStatus::Planned,
            notes: String::new(),
            display_name: String::new(),
            bio: String::new(),
            website: String::new(),
            signup_email: String::new(),
            image_path: String::new(),
            image_file: None,
            birthday: String::new(),
            brand_id: None,
            platform_id: None,
            keywords: vec![],
        }
    }

    #[test]
    fn workspace_round_trips_and_rejects_duplicate_ids() {
        let mut workspace = Workspace {
            business_name: "Example LLC".into(),
            brands: vec![],
            accounts: vec![account("one")],
            channels: vec![],
            categories: vec![],
            videos: vec![],
            series: vec![],
            inspirationals: vec![],
            posting: None,
            origin: None,
        };
        let json = serde_json::to_string(&workspace).unwrap();
        assert_eq!(serde_json::from_str::<Workspace>(&json).unwrap(), workspace);
        assert!(validate_workspace(&workspace).is_ok());
        workspace.accounts.push(account("one"));
        assert!(validate_workspace(&workspace).is_err());
    }

    #[test]
    fn accounts_saved_before_profiles_existed_still_load() {
        let workspace: Workspace = serde_json::from_str(r#"{"businessName":"","accounts":[{"id":"a","platform":"x","label":"Main","handle":"m","status":"active","notes":""}]}"#).unwrap();
        assert_eq!(workspace.accounts[0].bio, "");
        assert!(validate_workspace(&workspace).is_ok());
    }

    #[test]
    fn brand_pictures_and_per_social_overrides_survive_a_save() {
        let source = r#"{"businessName":"","brands":[{"id":"b","name":"Mia","notes":"","image":{"file":"a.jpg","banner":"b.jpg","prompt":"a fox"}},{"id":"c","name":"Old","notes":""}],"accounts":[{"id":"x","platform":"x","label":"Mia","handle":"mia","status":"planned","notes":"","imageFile":"c.jpg"}]}"#;
        let workspace: Workspace = serde_json::from_str(source).unwrap();
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["brands"][0]["image"]["banner"], "b.jpg");
        assert_eq!(saved["brands"][0]["image"]["prompt"], "a fox");
        assert!(saved["brands"][1].get("image").is_none());
        assert_eq!(saved["accounts"][0]["imageFile"], "c.jpg");
    }

    #[test]
    fn old_workspaces_load_and_channels_require_a_matching_account() {
        let mut workspace: Workspace = serde_json::from_str(r#"{"businessName":"Old LLC","accounts":[]}"#).unwrap();
        assert!(workspace.channels.is_empty());
        // Parts of older versions that are gone (setup ticks, developer logins) still load, and are dropped on save.
        let old: Workspace = serde_json::from_str(r#"{"businessName":"","accounts":[],"setup":{"x:app:plan":1},"developerLogins":{"tiktok":{"email":"main@example.com"}}}"#).unwrap();
        assert!(serde_json::to_value(&old).unwrap().get("developerLogins").is_none());
        workspace.accounts.push(account("account-1"));
        workspace.channels.push(Channel { id: "channel-1".into(), platform: Platform::Instagram, name: "Main".into(), handle: "main".into(), account_id: Some("account-1".into()), notes: String::new() });
        assert!(validate_workspace(&workspace).is_ok());
        workspace.channels[0].platform = Platform::Youtube;
        assert!(validate_workspace(&workspace).is_err());
    }

    #[test]
    fn profile_keywords_are_optional_and_kept() {
        let mut old = account("one");
        let json = serde_json::to_string(&old).unwrap();
        assert!(!json.contains("keywords"));
        assert_eq!(serde_json::from_str::<Account>(&json).unwrap(), old);
        old.keywords = vec!["massage".into(), "relaxation".into()];
        let json = serde_json::to_string(&old).unwrap();
        assert!(json.contains(r#""keywords":["massage","relaxation"]"#));
        assert_eq!(serde_json::from_str::<Account>(&json).unwrap(), old);
    }

    #[test]
    fn accounts_must_belong_to_a_saved_brand() {
        let mut workspace = Workspace { business_name: String::new(), brands: vec![Brand { id: "b".into(), name: "Massage With Mia".into(), notes: String::new(), image: None, ayrshare: None }], accounts: vec![account("one")], channels: vec![], categories: vec![], videos: vec![], series: vec![], inspirationals: vec![], posting: None, origin: None };
        workspace.accounts[0].brand_id = Some("b".into());
        let json = serde_json::to_string(&workspace).unwrap();
        assert!(json.contains(r#""brandId":"b""#));
        assert_eq!(serde_json::from_str::<Workspace>(&json).unwrap(), workspace);
        assert!(validate_workspace(&workspace).is_ok());
        workspace.accounts[0].brand_id = Some("missing".into());
        assert!(validate_workspace(&workspace).is_err());
    }

    #[test]
    fn text_edit_round_trips_and_old_videos_load_without_it() {
        let json = serde_json::json!({"businessName": "", "accounts": [], "brands": [{"id": "b", "name": "Mia"}],
            "categories": [{"id": "c", "brandId": "b", "name": "Quotes"}],
            "videos": [{"id": "v", "brandId": "b", "categoryId": "c", "title": "Old"},
                {"id": "w", "brandId": "b", "categoryId": "c", "title": "With text", "textEdit": {"sourcePath": "C:\\a.mp4", "overlays": [{"id": "o", "text": "Hop on", "start": 0, "end": 2.5, "animation": "pop", "position": "middle", "size": "medium", "style": "outline"}]}}]});
        let workspace: Workspace = serde_json::from_value(json).unwrap();
        assert!(workspace.videos[0].text_edit.is_none());
        let saved = serde_json::to_value(&workspace).unwrap();
        assert!(saved["videos"][0].get("textEdit").is_none());
        assert_eq!(saved["videos"][1]["textEdit"]["overlays"][0]["text"], "Hop on");
        assert_eq!(saved["videos"][1]["textEdit"]["overlays"][0]["animation"], "pop");
    }

    #[test]
    fn ayrshare_fields_round_trip_and_old_workspaces_load_without_them() {
        let json = serde_json::json!({"businessName": "", "accounts": [], "brands": [{"id": "b", "name": "Mia", "ayrshare": {"refId": "r1", "title": "Mia"}}],
            "categories": [{"id": "c", "brandId": "b", "name": "Quotes"}],
            "posting": {"autoSchedule": true, "times": ["09:00", "13:00", "18:00"]},
            "videos": [{"id": "v", "brandId": "b", "categoryId": "c", "title": "Old"},
                {"id": "w", "brandId": "b", "categoryId": "c", "title": "Queued", "media": {"url": "https://cdn.example/v.mp4", "at": 1},
                 "scheduled": {"tiktok": {"id": "p1", "at": 1700000000000u64, "state": "scheduled"}}}]});
        let workspace: Workspace = serde_json::from_value(json).unwrap();
        assert!(workspace.videos[0].scheduled.is_empty() && workspace.videos[0].media.is_none());
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["brands"][0]["ayrshare"]["refId"], "r1");
        assert_eq!(saved["posting"]["times"][2], "18:00");
        assert_eq!(saved["videos"][1]["scheduled"]["tiktok"]["id"], "p1");
        assert_eq!(saved["videos"][1]["media"]["url"], "https://cdn.example/v.mp4");
        assert!(saved["videos"][0].get("scheduled").is_none());
        let old: Workspace = serde_json::from_value(serde_json::json!({"businessName": "", "accounts": []})).unwrap();
        assert!(old.posting.is_none());
    }

    #[test]
    fn series_round_trip_and_episodes_need_their_series() {
        let json = serde_json::json!({"businessName": "", "accounts": [], "brands": [{"id": "b", "name": "Mia"}],
            "categories": [{"id": "c", "brandId": "b", "name": "Stories"}],
            "series": [{"id": "s", "brandId": "b", "title": "The Lost Key", "bible": "A rabbit looks for a key.", "story": "Pip loses a key and finds it in the meadow.", "characters": [{"id": "k", "name": "Pip", "imageFile": "x.jpg"}], "episodes": [{"id": "e1", "number": 1, "summary": "Pip loses the key."}]}],
            "videos": [{"id": "v", "brandId": "b", "categoryId": "c", "title": "Part 1", "seriesId": "s", "episode": 1}]});
        let mut workspace: Workspace = serde_json::from_value(json).unwrap();
        assert!(validate_workspace(&workspace).is_ok());
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["series"][0]["episodes"][0]["summary"], "Pip loses the key.");
        assert_eq!(saved["series"][0]["story"], "Pip loses a key and finds it in the meadow.");
        assert_eq!(saved["series"][0]["characters"][0]["imageFile"], "x.jpg");
        assert_eq!(saved["videos"][0]["seriesId"], "s");
        assert_eq!(saved["videos"][0]["episode"], 1);
        workspace.videos[0].series_id = Some("missing".into());
        assert!(validate_workspace(&workspace).is_err());
        workspace.videos[0].series_id = None;
        workspace.series.push(serde_json::json!({"id": "s2", "brandId": "nobody"}));
        assert!(validate_workspace(&workspace).is_err());
        workspace.series[1] = serde_json::json!({"id": "s", "brandId": "b"});
        assert!(validate_workspace(&workspace).is_err(), "duplicate ids");
        workspace.series[1] = serde_json::json!({"id": "s2", "brandId": "b", "bible": "x".repeat(MAX_SERIES_BYTES)});
        assert!(validate_workspace(&workspace).is_err(), "too large");
        let old: Workspace = serde_json::from_value(serde_json::json!({"businessName": "", "accounts": []})).unwrap();
        assert!(old.series.is_empty());
        assert!(serde_json::to_value(&old).unwrap().get("series").is_none());
    }

    #[test]
    fn inspirationals_and_video_queue_fields_round_trip() {
        let json = serde_json::json!({"businessName": "", "accounts": [], "brands": [{"id": "b", "name": "Mia"}],
            "categories": [{"id": "c", "brandId": "b", "name": "Inspirationals"}],
            "inspirationals": [{"brandId": "b", "direction": "calm quotes", "baseClips": ["C:\\a.mp4"], "audioTracks": [], "audioVolume": 0.35, "phrases": [{"id": "p1", "text": "Breathe slowly.", "createdAt": 1}]}],
            "videos": [{"id": "v", "brandId": "b", "categoryId": "c", "title": "Breathe slowly.", "inspirationalId": "p1", "baseClip": "C:\\a.mp4", "queueOrder": 2}]});
        let mut workspace: Workspace = serde_json::from_value(json).unwrap();
        assert!(validate_workspace(&workspace).is_ok());
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["inspirationals"][0]["phrases"][0]["text"], "Breathe slowly.");
        assert_eq!(saved["videos"][0]["inspirationalId"], "p1");
        assert_eq!(saved["videos"][0]["baseClip"], "C:\\a.mp4");
        assert_eq!(saved["videos"][0]["queueOrder"], 2);
        workspace.inspirationals.push(serde_json::json!({"brandId": "b", "phrases": []}));
        assert!(validate_workspace(&workspace).is_err(), "duplicate brandId");
        workspace.inspirationals[1] = serde_json::json!({"brandId": "missing", "phrases": []});
        assert!(validate_workspace(&workspace).is_err(), "unknown brand");
        let old: Workspace = serde_json::from_value(serde_json::json!({"businessName": "", "accounts": []})).unwrap();
        assert!(old.inspirationals.is_empty());
        assert!(serde_json::to_value(&old).unwrap().get("inspirationals").is_none());
    }

    #[test]
    fn origin_story_round_trips_and_old_workspaces_load_without_it() {
        let old: Workspace = serde_json::from_value(serde_json::json!({"businessName": "SoftWings LLC", "accounts": []})).unwrap();
        assert!(old.origin.is_none());
        assert!(serde_json::to_value(&old).unwrap().get("origin").is_none());
        let json = serde_json::json!({
            "businessName": "SoftWings LLC",
            "accounts": [],
            "origin": {"startedAt": "2026-12-03", "videoId": "v1", "note": "Where it all began."}
        });
        let mut workspace: Workspace = serde_json::from_value(json).unwrap();
        assert!(validate_workspace(&workspace).is_ok());
        let saved = serde_json::to_value(&workspace).unwrap();
        assert_eq!(saved["origin"]["startedAt"], "2026-12-03");
        assert_eq!(saved["origin"]["note"], "Where it all began.");
        workspace.origin = Some(serde_json::json!({"note": "x".repeat(MAX_ORIGIN_BYTES)}));
        assert!(validate_workspace(&workspace).is_err(), "oversized origin note");
    }

    #[test]
    fn videos_must_be_in_a_category_of_their_brand() {
        let mut workspace = Workspace { business_name: String::new(), brands: vec![Brand { id: "b".into(), name: "Mia".into(), notes: String::new(), image: None, ayrshare: None }], accounts: vec![], channels: vec![], categories: vec![VideoCategory { id: "c".into(), brand_id: "b".into(), name: "Rabbit".into(), defaults: None }], videos: vec![], series: vec![], inspirationals: vec![], posting: None, origin: None };
        workspace.videos.push(Video { id: "v".into(), brand_id: "b".into(), category_id: "c".into(), title: "Bunny".into(), media_source: String::new(), caption: String::new(), posted: vec![Platform::Tiktok], created_at: 1, generation: None, details: None, prompt: None, links: Default::default(), posted_at: Default::default(), series_id: None, episode: None, text_edit: None, scheduled: Default::default(), media: None, inspirational_id: None, base_clip: None, queue_order: None });
        let json = serde_json::to_string(&workspace).unwrap();
        assert_eq!(serde_json::from_str::<Workspace>(&json).unwrap(), workspace);
        assert!(validate_workspace(&workspace).is_ok());
        workspace.videos[0].brand_id = "other".into();
        assert!(validate_workspace(&workspace).is_err());
        workspace.videos[0].brand_id = "b".into();
        workspace.categories[0].brand_id = "missing".into();
        assert!(validate_workspace(&workspace).is_err());
    }

    #[test]
    fn videos_can_carry_an_ai_generation_in_progress() {
        let mut workspace = Workspace { business_name: String::new(), brands: vec![Brand { id: "b".into(), name: "Mia".into(), notes: String::new(), image: None, ayrshare: None }], accounts: vec![], channels: vec![], categories: vec![VideoCategory { id: "c".into(), brand_id: "b".into(), name: "Rabbit".into(), defaults: None }], videos: vec![], series: vec![], inspirationals: vec![], posting: None, origin: None };
        let json = serde_json::json!({"id": "v", "brandId": "b", "categoryId": "c", "title": "Bunny", "generation": {"sourceId": "s", "sourceName": "Main", "provider": "kling", "taskId": "t1", "prompt": "a rabbit", "status": "working"}});
        workspace.videos.push(serde_json::from_value(json).unwrap());
        assert!(validate_workspace(&workspace).is_ok());
        let saved = serde_json::to_value(&workspace.videos[0]).unwrap();
        assert_eq!(saved["generation"]["taskId"], "t1");
        workspace.videos[0].generation.as_mut().unwrap().status = "done".into();
        assert!(validate_workspace(&workspace).is_err());
        workspace.videos[0].generation = None;
        assert!(serde_json::to_value(&workspace.videos[0]).unwrap().get("generation").is_none());
    }

    #[test]
    fn facebook_profiles_load_from_workspace() {
        let workspace: Workspace = serde_json::from_str(r#"{"businessName":"","accounts":[{"id":"f","platform":"facebook","label":"Mia","handle":"","status":"planned","notes":""}]}"#).unwrap();
        assert_eq!(workspace.accounts[0].platform, Platform::Facebook);
    }

    #[test]
    fn workspaces_with_fields_this_version_does_not_know_still_load() {
        // A newer build (or a rolled-back one reading newer data) must never lock the user out of
        // their workspace: unknown fields are ignored, and the account's platform ID is kept.
        let json = br#"{"businessName":"Example LLC","brands":[{"id":"b1","name":"Brand","notes":"","colour":"red"}],
            "accounts":[{"id":"a1","platform":"instagram","label":"Main","handle":"example","status":"active","notes":"",
            "brandId":"b1","platformId":"17841400000000000","somethingNew":true}],"futureSection":[1,2]}"#;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("workspace.json");
        fs::write(&path, json).unwrap();
        let workspace = read_workspace(&path).unwrap();
        assert_eq!(workspace.accounts[0].platform_id.as_deref(), Some("17841400000000000"));
        assert_eq!(workspace.brands[0].name, "Brand");
        write_workspace(&path, &workspace).unwrap();
        assert_eq!(read_workspace(&path).unwrap(), workspace);
        assert!(fs::read_to_string(&path).unwrap().contains("\"platformId\": \"17841400000000000\""));
    }

    #[test]
    fn missing_file_returns_an_empty_workspace_and_corruption_is_reported() {
        let directory =
            std::env::temp_dir().join(format!("social-manager-test-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("missing-workspace.json");
        let _ = fs::remove_file(&path);
        assert_eq!(read_workspace(&path).unwrap(), Workspace::default());
        fs::write(&path, b"not json").unwrap();
        assert!(read_workspace(&path).is_err());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn saving_round_trips_and_does_not_overwrite_on_validation_failure() {
        let directory =
            std::env::temp_dir().join(format!("social-manager-save-test-{}", std::process::id()));
        let path = directory.join("workspace.json");
        let workspace = Workspace {
            business_name: "Example LLC".into(),
            brands: vec![],
            accounts: vec![account("one")],
            channels: vec![],
            categories: vec![],
            videos: vec![],
            series: vec![],
            inspirationals: vec![],
            posting: None,
            origin: None,
        };
        write_workspace(&path, &workspace).unwrap();
        assert_eq!(read_workspace(&path).unwrap(), workspace);
        let mut updated = workspace.clone();
        updated.business_name = "Updated LLC".into();
        write_workspace(&path, &updated).unwrap();
        assert_eq!(read_workspace(&path).unwrap(), updated);
        let mut invalid = workspace.clone();
        invalid.accounts.push(account("one"));
        assert!(write_workspace(&path, &invalid).is_err());
        assert_eq!(read_workspace(&path).unwrap(), updated);
        fs::remove_dir_all(directory).unwrap();
    }

    /// On Windows a window built inside a sync command deadlocks WebView2 and
    /// shows a blank white window, so every command that opens one is async.
    #[test]
    fn window_opening_commands_are_async() {
        let sources = [
            include_str!("lib.rs"),
            include_str!("posting.rs"),
            include_str!("ayrshare.rs"),
        ];
        let opens = ["open_remote", "make_window", "WebviewWindowBuilder"];
        for source in sources {
            for (index, _) in source.match_indices(concat!("#[tauri::", "command]")) {
                let rest = &source[index..];
                let signature = &rest[..rest.find('{').unwrap()];
                let body_end = rest.find("\n}").unwrap_or(rest.len());
                let body = &rest[..body_end];
                if opens.iter().any(|open| body.contains(open)) {
                    assert!(signature.contains("async fn"), "a command that opens a window must be async: {signature}");
                }
            }
        }
    }

    /// A command registered in the handler but missing from build.rs or the
    /// capability is rejected at runtime in the installed app.
    #[test]
    fn every_registered_command_is_allowed() {
        let source = include_str!("lib.rs");
        let start = source.find(concat!("generate_handler", "![")).unwrap();
        let handler = &source[start..];
        let handler = &handler[handler.find('[').unwrap() + 1..handler.find(']').unwrap()];
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/default.json");
        for command in handler.split(',').map(|item| item.trim()).filter(|item| !item.is_empty()) {
            let name = command.rsplit("::").next().unwrap();
            assert!(build.contains(&format!("\"{name}\"")), "{name} is missing from build.rs");
            let permission = format!("\"allow-{}\"", name.replace('_', "-"));
            assert!(capability.contains(&permission), "{name} is missing from capabilities/default.json");
        }
    }
}
