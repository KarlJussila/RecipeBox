//! The app's own copy of opencode (see install.rs), which knows how to talk to AI services. One
//! private opencode server does everything: the accounts and models in Settings (see
//! accounts.rs), and the AI jobs, many at once (see jobs.rs). It starts when it's first needed
//! and stops after a while without use, since it takes a few hundred MB of memory.
//!
//! opencode's config folder is the app's `.opencode`: the agents for reading pages
//! and tagging, and the plugin with their tools, which posts each call back to the
//! app (see tools.rs). Everything opencode saves, sign-ins included, is in the app's data
//! folder, so nothing is shared with an opencode the user has installed. opencode also looks
//! for skills and config in `~/.agents` and `~/.opencode`, and in every folder above the
//! job's, so it gets an empty home of its own and no project config. A provider
//! that opencode doesn't know can be added for the app in `opencode-config/opencode.json`
//! in its data folder.

use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use reqwest::Method;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::Mutex;

use crate::tools::Tools;

const START_TIMEOUT: Duration = Duration::from_secs(30);
/// A new server lists nothing until its plugins have loaded. opencode's own commands wait this long too.
const PLUGINS_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
/// How long the server is kept after its last use, for the next recipe.
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, Default)]
pub struct Opencode(Arc<Inner>);

#[derive(Default)]
struct Inner {
    server: Mutex<Option<Server>>,
    users: StdMutex<Users>,
}

/// What still needs the server.
#[derive(Default)]
struct Users {
    jobs: usize,
    /// The AI settings are open. A sign-in can be waiting on the browser, without any requests.
    settings: bool,
    changes: u64,
}

struct Server {
    // Stops when dropped, and when the app quits, since the server ends once its stdin closes.
    child: Child,
    /// Held open so the server can still write to it.
    _stdout: BufReader<ChildStdout>,
    address: Address,
}

#[derive(Clone)]
pub struct Address {
    url: String,
    password: String,
}

/// Keeps the server running until it's dropped.
pub struct InUse(Opencode);

impl Drop for InUse {
    fn drop(&mut self) {
        self.0.change(|users| users.jobs -= 1);
    }
}

impl Opencode {
    pub fn keep_for_job(&self) -> InUse {
        self.change(|users| users.jobs += 1);
        InUse(self.clone())
    }

    pub fn keep_for_settings(&self, open: bool) {
        self.change(|users| users.settings = open);
    }

    /// Notes what needs the server, and stops it later if that turns out to have been the last use.
    fn change(&self, change: impl FnOnce(&mut Users)) {
        let unused = {
            let mut users = self.0.users.lock().unwrap();
            change(&mut users);
            users.changes += 1;
            (users.jobs == 0 && !users.settings).then_some(users.changes)
        };
        let Some(changes) = unused else { return };
        let opencode = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(IDLE_TIMEOUT).await;
            let mut server = opencode.0.server.lock().await;
            if opencode.0.users.lock().unwrap().changes == changes {
                server.take();
            }
        });
    }

    /// The running server's address, starting it if needed.
    pub async fn address(&self, data_dir: &Path, agent_dir: &Path, tools: &Tools) -> Result<Address, String> {
        let mut server = self.0.server.lock().await;
        if let Some(running) = server.as_mut()
            && matches!(running.child.try_wait(), Ok(None))
        {
            return Ok(running.address.clone());
        }
        let started = start(data_dir, agent_dir, tools).await?;
        let address = started.address.clone();
        *server = Some(started);
        Ok(address)
    }
}

impl Address {
    /// Sends a request to opencode's API and returns the answer's `data`.
    pub async fn send(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value, String> {
        let failed = |e: reqwest::Error| format!("opencode didn't answer ({})", e.without_url());
        let client = reqwest::Client::builder().no_proxy().timeout(REQUEST_TIMEOUT).build().map_err(failed)?;
        let mut request = client.request(method, format!("{}{path}", self.url)).basic_auth("opencode", Some(&self.password));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(failed)?;
        let status = response.status();
        let text = response.text().await.map_err(failed)?;
        let mut answer: Value = serde_json::from_str(&text).unwrap_or_default();
        if !status.is_success() {
            let message = answer["message"].as_str().or(answer["data"]["message"].as_str());
            return Err(message.map(String::from).unwrap_or_else(|| format!("opencode answered with an error ({status})")));
        }
        Ok(answer["data"].take())
    }
}

/// opencode, set up to use only the app's own folders. `home` stands in for the user's home
/// folder, and it runs there.
fn command(binary: &Path, data_dir: &Path, agent_dir: &Path, home: &Path) -> Command {
    let mut command = crate::install::hidden(binary);
    // Any inherited from the user's shell would bring their setup back in.
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("OPENCODE_") {
            command.env_remove(name);
        }
    }
    let user_config = data_dir.join("opencode-config/opencode.json");
    if user_config.is_file() {
        command.env("OPENCODE_CONFIG", user_config);
    }
    // opencode looks for these on macOS too.
    for (name, folder) in [("XDG_DATA_HOME", "data"), ("XDG_STATE_HOME", "state"), ("XDG_CACHE_HOME", "cache"), ("XDG_CONFIG_HOME", "config")] {
        command.env(name, data_dir.join("opencode").join(folder));
    }
    command
        .env("OPENCODE_CONFIG_DIR", agent_dir)
        .env("OPENCODE_TEST_HOME", home)
        // Claude Code's instructions and skills are for coding, not recipes.
        .env("OPENCODE_DISABLE_CLAUDE_CODE", "1")
        // Without this, opencode walks up from its folder to / and loads every .opencode,
        // .agents, and opencode.json on the way.
        .env("OPENCODE_DISABLE_PROJECT_CONFIG", "1")
        .env("OPENCODE_DISABLE_AUTOUPDATE", "1")
        // opencode takes its project folder from PWD when set, which is inherited
        // from whatever launched the app.
        .current_dir(home)
        .env("PWD", home)
        .kill_on_drop(true);
    command
}

async fn start(data_dir: &Path, agent_dir: &Path, tools: &Tools) -> Result<Server, String> {
    let binary = crate::install::ensure(data_dir, |_| {}).await?;
    let home = data_dir.join("opencode-home");
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let password = uuid::Uuid::new_v4().simple().to_string();
    // A file, since a pipe that nobody reads would fill up and stop the server.
    let errors = data_dir.join("opencode/server-errors.log");
    let errors_file = std::fs::File::create(&errors).map_err(|e| e.to_string())?;
    let mut child = command(&binary, data_dir, agent_dir, &home)
        .args(["serve", "--stdio"])
        .env("OPENCODE_PASSWORD", &password)
        .env("RECIPEBOX_TOOL_URL", &tools.url)
        .env("RECIPEBOX_TOOL_KEY", &tools.key)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(errors_file)
        .spawn()
        .map_err(|e| format!("Couldn't start opencode ({e})"))?;

    // It prints its address on one line once it's ready.
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    let read = tokio::time::timeout(START_TIMEOUT, stdout.read_line(&mut line)).await;
    if read.is_err() {
        return Err("opencode took too long to start".into());
    }
    let url = serde_json::from_str::<Value>(&line).ok().and_then(|v| v["url"].as_str().map(String::from));
    let url = url.ok_or_else(|| {
        // The reason comes first, and where in opencode it happened after it.
        let errors = std::fs::read_to_string(&errors).unwrap_or_default();
        let reason = errors.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("it gave no reason");
        format!("opencode didn't start ({reason})")
    })?;
    let address = Address { url, password };

    let _ = tokio::time::timeout(PLUGINS_TIMEOUT, async {
        loop {
            let plugins = address.send(Method::GET, "/api/plugin", None).await;
            if plugins.is_ok_and(|p| p.as_array().is_some_and(|p| !p.is_empty())) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    Ok(Server { child, _stdout: stdout, address })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for opencode that fails the way it does when it can't create its config folder.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_start_says_why() {
        use std::os::unix::fs::PermissionsExt;
        let data = std::env::temp_dir().join(format!("recipebox-start-{}", uuid::Uuid::new_v4()));
        let program = data.join("opencode/versions").join(crate::install::VERSION).join("opencode");
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        std::fs::write(&program, "#!/bin/sh\nprintf '\\nError: permission denied\\n  at mkdir\\n' >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let answer = Opencode::default().address(&data, &data, &Tools::default()).await.map(|_| ());
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(answer, Err("opencode didn't start (Error: permission denied)".into()));
    }
}
