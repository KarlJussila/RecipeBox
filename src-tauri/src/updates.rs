//! Updates the app in place, from the latest published GitHub release.
//!
//! The updater only installs a download signed with the private half of the key in
//! `tauri.conf.json`. The release workflow signs it.

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

#[derive(Default)]
pub struct Found {
    /// The newer version the last check found.
    update: Mutex<Option<Update>>,
    /// On Windows, its installer, waiting to run.
    installer: Mutex<Option<Vec<u8>>>,
}

/// Whether this copy came from an installer that an update can replace. One built and copied
/// into place by hand didn't.
pub fn possible() -> bool {
    tauri::utils::platform::bundle_type().is_some()
}

/// The newer version's number, or nothing when this is the latest.
#[tauri::command]
pub async fn check_for_update(app: AppHandle, found: State<'_, Found>) -> Result<Option<String>, String> {
    let updater = app.updater_builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|u| u.version.clone());
    *found.update.lock().unwrap() = update;
    Ok(version)
}

/// Downloads the version the last check found and puts it in this one's place. `progress` gets
/// the percentage downloaded. The new version runs from the next start.
///
/// On Windows it's only downloaded, since its installer closes the app. `restart_into_update`
/// runs it, once nothing would be lost.
#[tauri::command]
pub async fn install_update(found: State<'_, Found>, progress: Channel<u64>) -> Result<(), String> {
    let update = found.update()?;
    let (mut done, mut shown) = (0, 0);
    let bytes = update
        .download(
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
        .map_err(|e| e.to_string())?;
    if cfg!(windows) {
        *found.installer.lock().unwrap() = Some(bytes);
        return Ok(());
    }
    // A .deb waits here for the computer's password.
    tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

/// Reopens the app as the version `install_update` got. On Windows the installer does that.
#[tauri::command]
pub fn restart_into_update(app: AppHandle, found: State<'_, Found>) -> Result<(), String> {
    let installer = found.installer.lock().unwrap().take();
    match installer {
        Some(bytes) => {
            let update = found.update()?;
            // The installer ends the app too abruptly for the window's place to be saved.
            let _ = app.save_window_state(StateFlags::all());
            update.install(bytes).map_err(|e| e.to_string())
        }
        None => {
            app.request_restart();
            Ok(())
        }
    }
}

impl Found {
    fn update(&self) -> Result<Update, String> {
        self.update.lock().unwrap().clone().ok_or_else(|| "There's no update to install".into())
    }
}
