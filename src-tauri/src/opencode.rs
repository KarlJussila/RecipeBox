//! Runs AI jobs through the app's own copy of opencode (see install.rs), with the model and
//! the accounts chosen in Settings (see accounts.rs).
//!
//! opencode's config folder is the app's `.opencode`: the agents for reading pages
//! and tagging, and the plugin with their tools, which posts each call back to the
//! app (see tools.rs). Everything opencode saves, sign-ins included, is in the app's data
//! folder, so nothing is shared with an opencode the user has installed. opencode also looks
//! for skills and config in `~/.agents` and `~/.opencode`, and in every folder above the
//! job's, so each job gets an empty home of its own and no project config. A provider
//! that opencode doesn't know can be added for the app in `opencode-config/opencode.json`
//! in its data folder.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::Notify;

// Small local models can take several minutes over a page.
const TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    /// Also the bearer token for the job's tools.
    pub id: String,
    /// The provider, a slash, and the model.
    pub model: String,
    /// One of the agents in `.opencode/agent`.
    pub agent: String,
    pub message: String,
    /// Files for the agent to read, by name, such as the page it reads a recipe from.
    #[serde(default)]
    pub files: HashMap<String, String>,
    /// An earlier job's session, to send this message to instead of starting a new one.
    #[serde(default)]
    pub session: Option<String>,
}

/// How a job ended: the model's closing words, and its session, to send it more.
#[derive(Serialize)]
pub struct Ended {
    pub text: String,
    pub session: Option<String>,
}

/// One opencode session at a time: tagging and page reading queue up behind each other.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// opencode, set up to use only the app's own folders. `home` stands in for the user's home
/// folder, and `cwd` is the folder it runs in.
pub fn command(binary: &Path, data_dir: &Path, agent_dir: &Path, home: &Path, cwd: &Path) -> Command {
    let mut command = Command::new(binary);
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
        .current_dir(cwd)
        .env("PWD", cwd)
        .kill_on_drop(true);
    command
}

/// The folder a job runs in, with its files.
fn sandbox(data_dir: &Path) -> PathBuf {
    data_dir.join("opencode-sandbox")
}

/// Writes files into the sandbox, where the model reads them. Each name must be a plain file name.
fn write_files(sandbox: &Path, files: &HashMap<String, String>) -> Result<(), String> {
    for (name, text) in files {
        let path = sandbox.join(name);
        if path.parent() != Some(sandbox) {
            return Err(format!("A job's file must be a plain name, not {name}"));
        }
        std::fs::write(path, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Runs a job to the end and returns the model's closing words and its session. Results
/// arrive through the job's tools, not this text. A tool answer can end the job early
/// through `end`; opencode is then stopped, and the words and session are empty.
/// `agent_dir` is the app's `.opencode`.
pub async fn run(data_dir: &Path, agent_dir: &Path, job: &Job, end: Arc<Notify>) -> Result<Ended, String> {
    let binary = crate::install::ensure(data_dir, |_| {}).await?;
    let sandbox = sandbox(data_dir);
    let _turn = ONE_AT_A_TIME.lock().await;
    // The sandbox holds only this job's files.
    let _ = std::fs::remove_dir_all(&sandbox);
    std::fs::create_dir_all(&sandbox).map_err(|e| e.to_string())?;
    write_files(&sandbox, &job.files)?;
    let home = data_dir.join("opencode-home");
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;

    let mut command = command(&binary, data_dir, agent_dir, &home, &sandbox);
    // --standalone runs a private server instead of the shared background
    // service, so the job reads this config and killing this process on
    // timeout also ends the session.
    command.args(["run", "--standalone", "--agent", &job.agent, "--format", "json", "-m", &job.model]);
    if let Some(session) = &job.session {
        command.args(["--session", session]);
    }
    let mut child = command
        .env("RECIPEBOX_TOOL_URL", format!("http://127.0.0.1:{}/tool", crate::server::PORT))
        .env("RECIPEBOX_JOB", &job.id)
        // The message goes in on stdin: a page's text can pass the limit on the
        // size of a single command-line argument.
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't start opencode ({e})"))?;

    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let collect = async {
        let (mut out, mut err) = (String::new(), String::new());
        let send = async move {
            let _ = stdin.write_all(job.message.as_bytes()).await;
            // Dropping stdin closes it, which ends the message.
        };
        let _ = tokio::join!(send, stdout.read_to_string(&mut out), stderr.read_to_string(&mut err));
        let status = child.wait().await;
        (out, err, status)
    };
    let (out, err, status) = tokio::select! {
        finished = tokio::time::timeout(TIMEOUT, collect) => finished.map_err(|_| "opencode took too long to answer".to_string())?,
        // Returning drops the child, which kills it (kill_on_drop).
        _ = end.notified() => return Ok(Ended { text: String::new(), session: None }),
    };

    // opencode retries a failed model call itself, so an error event only matters
    // when the run as a whole fails.
    let mut text = String::new();
    let mut session = None;
    let mut last_error = None;
    for line in out.lines() {
        let Ok(event) = serde_json::from_str::<Value>(line) else { continue };
        if session.is_none() {
            session = event["sessionID"].as_str().map(String::from);
        }
        match event["type"].as_str() {
            Some("text") => text.push_str(event["part"]["text"].as_str().unwrap_or("")),
            Some("error") => {
                let message = event["error"]["data"]["message"].as_str().or(event["error"]["message"].as_str());
                last_error = Some(message.unwrap_or("unknown error").to_string());
            }
            _ => {}
        }
    }
    match status {
        Ok(s) if s.success() => Ok(Ended { text, session }),
        status => Err(match last_error {
            Some(message) => format!("opencode: {message}"),
            None => {
                let detail = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no details");
                let code = status.map(|s| s.to_string()).unwrap_or_default();
                format!("opencode failed ({code}): {detail}")
            }
        }),
    }
}
