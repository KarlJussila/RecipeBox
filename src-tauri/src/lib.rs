mod accounts;
mod backup;
mod db;
mod fetch;
mod install;
mod jobs;
mod opencode;
#[cfg(target_os = "macos")]
mod print;
mod recipe_file;
mod server;
mod thumbs;
mod tools;
mod updates;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::{Manager, State};

use db::{Db, Recipe, RecipeSummary};
use server::{ImportBridge, ImportRequest};

pub struct AppState {
    pub db: Mutex<Db>,
    pub imports: ImportBridge,
    pub tools: tools::Tools,
    opencode: opencode::Opencode,
    cancel_install: tokio::sync::Notify,
    data_dir: PathBuf,
    images_dir: PathBuf,
    /// Each photo's height over its width, by file name. A photo's file is never rewritten
    /// under the same name, so a shape read once holds.
    aspects: Mutex<HashMap<String, f64>>,
    /// Caps concurrent thumbnail decodes/resizes so bursts don't starve the webview compositor.
    image_permits: Arc<tokio::sync::Semaphore>,
}

impl AppState {
    fn db_path(&self) -> PathBuf {
        self.data_dir.join("recipes.db")
    }

    fn remove_image(&self, name: Option<String>) {
        if let Some(name) = name {
            let _ = std::fs::remove_file(self.images_dir.join(name));
        }
    }
}

type Result<T> = std::result::Result<T, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    data_dir: PathBuf,
    images_dir: PathBuf,
    extension_dir: Option<PathBuf>,
    extension_port: u16,
    /// Whether the app can replace itself with a newer version (see updates.rs).
    can_update: bool,
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, state: State<AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: state.data_dir.clone(),
        images_dir: state.images_dir.clone(),
        extension_dir: bundled(&app, "extension").ok(),
        extension_port: server::PORT,
        can_update: updates::possible(),
    }
}

#[tauri::command]
fn list_recipes(state: State<AppState>) -> Result<Vec<RecipeSummary>> {
    let mut recipes = state.db.lock().unwrap().list()?;
    // The library lays photos out at their own shape, so it needs each one's shape before
    // it loads. Only the file's header is read, and only the first time.
    let mut aspects = state.aspects.lock().unwrap();
    for r in &mut recipes {
        let Some(file) = &r.image else { continue };
        r.image_aspect = aspects.get(file).copied().or_else(|| {
            let size = imagesize::size(state.images_dir.join(file)).ok().filter(|s| s.width > 0)?;
            let aspect = size.height as f64 / size.width as f64;
            aspects.insert(file.clone(), aspect);
            Some(aspect)
        });
    }
    Ok(recipes)
}

/// The next recipe waiting for automatic tagging, newest first, from those saved at `since` or later
/// that aren't in `except`.
#[tauri::command]
fn next_untagged(state: State<AppState>, since: String, except: Vec<String>) -> Result<Option<String>> {
    state.db.lock().unwrap().next_untagged(&since, &except)
}

#[tauri::command]
fn count_untagged(state: State<AppState>, since: String) -> Result<db::Untagged> {
    state.db.lock().unwrap().count_untagged(&since)
}

#[tauri::command]
fn get_recipe(state: State<AppState>, id: String) -> Result<Option<Recipe>> {
    state.db.lock().unwrap().get(&id)
}

#[tauri::command]
fn save_recipe(state: State<AppState>, mut recipe: Recipe) -> Result<Recipe> {
    let old_image = state.db.lock().unwrap().save(&mut recipe)?;
    state.remove_image(old_image);
    Ok(recipe)
}

#[tauri::command]
fn delete_recipe(state: State<AppState>, id: String) -> Result<()> {
    let image = state.db.lock().unwrap().delete(&id)?;
    state.remove_image(image);
    Ok(())
}

#[tauri::command]
fn set_recipe_tags(
    state: State<AppState>,
    id: String,
    tags: Vec<String>,
    categories: Option<HashMap<String, String>>,
) -> Result<Vec<String>> {
    state.db.lock().unwrap().set_tags(&id, &tags, &categories.unwrap_or_default())
}

#[tauri::command]
fn create_tag(state: State<AppState>, name: String, category: Option<String>) -> Result<()> {
    state.db.lock().unwrap().create_tag(&name, category.as_deref())
}

#[tauri::command]
fn set_tag_category(state: State<AppState>, name: String, category: Option<String>) -> Result<()> {
    state.db.lock().unwrap().set_tag_category(&name, category.as_deref())
}

#[tauri::command]
fn search_recipes(state: State<AppState>, query: String) -> Result<Vec<String>> {
    state.db.lock().unwrap().search(&query)
}

#[tauri::command]
fn find_by_source_url(state: State<AppState>, url: String) -> Result<Option<String>> {
    state.db.lock().unwrap().find_by_source_url(&url)
}

#[tauri::command]
fn all_tags(state: State<AppState>) -> Result<Vec<db::Tag>> {
    state.db.lock().unwrap().all_tags()
}

#[tauri::command]
fn rename_tag(state: State<AppState>, from: String, to: String) -> Result<()> {
    state.db.lock().unwrap().rename_tag(&from, &to)
}

#[tauri::command]
fn delete_tag(state: State<AppState>, name: String) -> Result<()> {
    state.db.lock().unwrap().delete_tag(&name)
}

#[tauri::command]
async fn fetch_page(url: String) -> Result<fetch::Page> {
    fetch::fetch_page(&url).await
}

#[tauri::command]
async fn download_image(state: State<'_, AppState>, url: String, referer: Option<String>) -> Result<String> {
    fetch::download_image(&url, referer.as_deref(), &state.images_dir).await
}

/// Saves raw image bytes (from a paste or a dropped file) and returns the file name.
#[tauri::command]
fn save_image_bytes(state: State<AppState>, request: Request) -> Result<String> {
    match request.body() {
        InvokeBody::Raw(bytes) => fetch::save_image(bytes, &state.images_dir),
        InvokeBody::Json(_) => Err("Expected image bytes".into()),
    }
}

#[tauri::command]
fn opencode_status(state: State<AppState>) -> install::Status {
    install::status(&state.data_dir)
}

/// Downloads opencode if the app doesn't have it yet, sending the number of bytes so far.
/// Returns false if `cancel_opencode_install` stopped it.
#[tauri::command]
async fn install_opencode(state: State<'_, AppState>, progress: Channel<u64>) -> Result<bool> {
    let install = install::ensure(&state.data_dir, |done| {
        let _ = progress.send(done);
    });
    tokio::select! {
        done = install => done.map(|_| true),
        _ = state.cancel_install.notified() => Ok(false),
    }
}

#[tauri::command]
fn cancel_opencode_install(state: State<AppState>) {
    state.cancel_install.notify_waiters();
}

/// The opencode server for the AI settings, which keep it running until `close_accounts`.
async fn accounts_server(app: &tauri::AppHandle, state: &AppState) -> Result<opencode::Address> {
    state.opencode.keep_for_settings(true);
    state.opencode.address(&state.data_dir, &agent_dir(app)?, &state.tools).await
}

/// Asks opencode about its AI services and signs in and out of them (see accounts.rs).
#[tauri::command]
async fn opencode_api(app: tauri::AppHandle, state: State<'_, AppState>, method: String, path: String, body: Option<Value>) -> Result<Value> {
    accounts::request(&accounts_server(&app, &state).await?, &method, &path, body).await
}

#[tauri::command]
async fn opencode_models(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Vec<accounts::Model>> {
    accounts::models(&accounts_server(&app, &state).await?).await
}

#[tauri::command]
fn close_accounts(state: State<AppState>) {
    state.opencode.keep_for_settings(false);
}

/// The model's agents, tools, and messages: the repo's `.opencode` in development,
/// and the copy in the bundle's resources once installed.
fn agent_dir(app: &tauri::AppHandle) -> Result<PathBuf> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.opencode"));
    }
    bundled(app, ".opencode")
}

/// A folder that comes with the app. On Linux, Tauri only looks in /usr/lib, where a package
/// would put it. A copy installed by hand has it next to the program.
fn bundled(app: &tauri::AppHandle, name: &str) -> Result<PathBuf> {
    if cfg!(target_os = "linux")
        && let Ok(program) = std::env::current_exe()
        && let folder = program.with_file_name(name)
        && folder.is_dir()
    {
        return Ok(folder);
    }
    let folder = app.path().resolve(name, tauri::path::BaseDirectory::Resource).map_err(|e| e.to_string())?;
    // On Windows it starts with \\?\, which Chrome's folder window refuses.
    Ok(dunce::simplified(&folder).to_path_buf())
}

/// Runs one AI job, with one of the agents in `.opencode`.
#[tauri::command]
async fn opencode_run(app: tauri::AppHandle, state: State<'_, AppState>, job: jobs::Job) -> Result<jobs::Ended> {
    jobs::run(&state.opencode, &state.tools, &state.data_dir, &agent_dir(&app)?, &job).await
}

#[tauri::command]
fn resolve_tool_call(state: State<'_, AppState>, call: String, result: tools::ToolResult) {
    state.tools.resolve(&call, result);
}

/// App settings live in a small JSON file next to the database. They aren't in backups,
/// since they're about this computer.
#[tauri::command]
fn get_settings(state: State<AppState>) -> Value {
    std::fs::read_to_string(state.data_dir.join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| Value::Object(Default::default()))
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: Value) -> Result<()> {
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(state.data_dir.join("settings.json"), text).map_err(|e| e.to_string())
}

#[tauri::command]
fn take_pending_imports(state: State<AppState>) -> Vec<ImportRequest> {
    state.imports.take_pending()
}

#[tauri::command]
fn resolve_import(state: State<AppState>, id: String, result: Value) {
    state.imports.resolve(&id, result);
}

#[tauri::command]
async fn export_backup(state: State<'_, AppState>, dest: PathBuf) -> Result<()> {
    let db = state.db.lock().unwrap();
    backup::export(&db, &state.images_dir, &dest)
}

/// Replaces the whole library with the contents of a backup file.
/// The current library is kept in the backups folder first.
#[tauri::command]
async fn restore_backup(state: State<'_, AppState>, src: PathBuf) -> Result<()> {
    let staging = state.data_dir.join(format!("restore-{}", uuid::Uuid::new_v4()));
    let unpacked = backup::unpack(&src, &staging);
    let result = unpacked.and_then(|(db_path, images_dir)| {
        let mut db = state.db.lock().unwrap();
        let stamp = chrono::Local::now().format("%Y-%m-%d-%H%M%S");
        db.backup_to(&state.data_dir.join("backups").join(format!("before-restore-{stamp}.db")))?;

        // Close the current database before swapping files underneath it.
        *db = Db::open(Path::new(":memory:"))?;
        let live = state.db_path();
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", live.display()));
        }
        std::fs::rename(&db_path, &live).map_err(|e| e.to_string())?;
        let old_images = state.data_dir.join(format!("images-old-{stamp}"));
        let _ = std::fs::rename(&state.images_dir, &old_images);
        std::fs::rename(&images_dir, &state.images_dir).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&old_images);
        *db = Db::open(&live)?;
        Ok(())
    });
    let _ = std::fs::remove_dir_all(&staging);
    result
}

#[tauri::command]
async fn export_recipes(state: State<'_, AppState>, ids: Vec<String>, dest: PathBuf) -> Result<()> {
    let db = state.db.lock().unwrap();
    recipe_file::export(&db, &state.images_dir, &ids, &dest)
}

/// Lists the recipes in a recipe file, to choose which to add.
#[tauri::command]
async fn read_recipe_file(state: State<'_, AppState>, src: PathBuf) -> Result<Vec<recipe_file::Listed>> {
    let db = state.db.lock().unwrap();
    recipe_file::list(&db, &src)
}

#[tauri::command]
async fn import_recipes(state: State<'_, AppState>, src: PathBuf, ids: Vec<String>) -> Result<Vec<String>> {
    let mut db = state.db.lock().unwrap();
    recipe_file::import(&mut db, &state.images_dir, &src, &ids)
}

/// Removes images that no recipe refers to, e.g. from an import that was abandoned.
fn remove_orphan_images(db: &Db, images_dir: &Path) {
    let Ok(used) = db.image_files() else { return };
    let used: std::collections::HashSet<&str> = used.iter().map(String::as_str).collect();
    thumbs::remove_unused(images_dir, &used);
    let Ok(entries) = std::fs::read_dir(images_dir) else { return };
    let day_ago = SystemTime::now() - Duration::from_secs(24 * 60 * 60);
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let old = entry.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < day_ago);
        if old && entry.file_type().is_ok_and(|t| t.is_file()) && !used.contains(name.as_str()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Serves recipe photos to the webview at recipeimg://localhost/<file name>, and their
/// card-sized copies at recipeimg://localhost/thumb/<file name>. File names are random
/// and never reused, so they can be cached forever.
fn serve_image(app: &tauri::AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let path = path.trim_start_matches('/');
    let (name, thumb) = match path.strip_prefix("thumb/") {
        Some(name) => (name, true),
        None => (path, false),
    };
    let not_found = || tauri::http::Response::builder().status(404).body(Vec::new()).unwrap();
    if name.is_empty() || name.contains(['/', '\\']) || name.starts_with('.') {
        return not_found();
    }
    let images_dir = &app.state::<AppState>().images_dir;
    let (bytes, mime) = match thumb.then(|| thumbs::get(images_dir, name)).flatten() {
        Some(bytes) => (bytes, "image/jpeg"),
        None => match std::fs::read(images_dir.join(name)) {
            Ok(bytes) => (bytes, photo_type(name)),
            Err(_) => return not_found(),
        },
    };
    tauri::http::Response::builder()
        .header("Content-Type", mime)
        // WebKitGTK only loads custom-scheme images as CORS requests (see RecipeImage).
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .body(bytes)
        .unwrap()
}

fn photo_type(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "heic" => "image/heic",
        _ => "image/jpeg",
    }
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }));
    }
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Found::default())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("recipeimg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            let permits = app.state::<AppState>().image_permits.clone();
            tauri::async_runtime::spawn(async move {
                let Ok(_permit) = permits.acquire_owned().await else { return };
                let res = tauri::async_runtime::spawn_blocking(move || serve_image(&app, &path)).await;
                if let Ok(response) = res {
                    responder.respond(response);
                }
            });
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let images_dir = data_dir.join("images");
            std::fs::create_dir_all(&images_dir)?;
            let db = Db::open(&data_dir.join("recipes.db"))?;
            if let Err(e) = backup::daily_snapshot(&db, &data_dir.join("backups")) {
                eprintln!("Daily backup failed: {e}");
            }
            remove_orphan_images(&db, &images_dir);
            app.manage(AppState {
                db: Mutex::new(db),
                imports: ImportBridge::default(),
                tools: Default::default(),
                opencode: Default::default(),
                cancel_install: Default::default(),
                data_dir,
                images_dir,
                aspects: Default::default(),
                image_permits: Arc::new(tokio::sync::Semaphore::new(4)),
            });

            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            // The browser extension opens recipebox:// links to launch or raise the app.
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |_| focus_main_window(&handle));
            }
            server::start(app.handle().clone());

            // Without clipboard access, Windows asks for permission when Add a recipe looks there
            // for a link.
            let window = &app.config().app.windows[0];
            tauri::WebviewWindowBuilder::from_config(app.handle(), window)?.enable_clipboard_access().build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            list_recipes,
            next_untagged,
            count_untagged,
            get_recipe,
            save_recipe,
            delete_recipe,
            set_recipe_tags,
            create_tag,
            set_tag_category,
            search_recipes,
            find_by_source_url,
            all_tags,
            rename_tag,
            delete_tag,
            fetch_page,
            download_image,
            save_image_bytes,
            opencode_status,
            install_opencode,
            cancel_opencode_install,
            opencode_api,
            opencode_models,
            close_accounts,
            opencode_run,
            resolve_tool_call,
            get_settings,
            save_settings,
            take_pending_imports,
            resolve_import,
            export_backup,
            restore_backup,
            export_recipes,
            read_recipe_file,
            import_recipes,
            #[cfg(target_os = "macos")]
            print::print_page,
            updates::check_for_update,
            updates::install_update,
            updates::restart_into_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Recipe Box");
}
