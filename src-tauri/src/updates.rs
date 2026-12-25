//! Updates the app in place on a Mac, from the latest published GitHub release.
//!
//! The updater only installs a download signed with the private half of the key in
//! `tauri.macos.conf.json`. The release workflow signs it.

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The newer version the last check found.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

/// The newer version's number, or nothing when this is the latest.
#[tauri::command]
pub async fn check_for_update(app: AppHandle, found: State<'_, Found>) -> Result<Option<String>, String> {
    let updater = app.updater_builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|u| u.version.clone());
    *found.0.lock().unwrap() = update;
    Ok(version)
}

/// Downloads the version the last check found and puts it in this one's place. `progress` gets
/// the percentage downloaded. The new version runs from the next start.
#[tauri::command]
pub async fn install_update(found: State<'_, Found>, progress: Channel<u64>) -> Result<(), String> {
    let update = found.0.lock().unwrap().clone().ok_or("There's no update to install")?;
    let (mut done, mut shown) = (0, 0);
    update
        .download_and_install(
            |bytes, total| {
                done += bytes as u64;
                let percent = total.filter(|t| *t > 0).map_or(0, |t| (done * 100 / t).min(100));
                if percent > shown {
                    shown = percent;
                    let _ = progress.send(percent);
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}
