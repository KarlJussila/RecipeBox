//! Runs AI jobs through the opencode CLI. opencode reaches OpenCode Zen's free
//! models (they only accept requests from opencode itself), and an OpenAI-compatible
//! service set up in Settings is added to it as a provider, so every model is used
//! the same way.
//!
//! opencode's config folder is the app's `.opencode`: the agents for reading pages
//! and tagging, and the plugin with their tools, which posts each call back to the
//! app (see tools.rs). So the user's global opencode setup (instructions for coding
//! agents, plugins, providers) stays out of the jobs. opencode also looks for skills
//! and config in `~/.agents` and `~/.opencode`, and in every folder above the job's,
//! so each job gets an empty home of its own and no project config. A provider can
//! still be added for the app in `opencode-config/opencode.json` in its data folder.
//!
//! The service, when there is one, goes in through OPENCODE_CONFIG_CONTENT.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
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
    pub model: String,
    /// An OpenAI-compatible service, or none for opencode's own models.
    pub service: Option<Service>,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub base_url: String,
    pub api_key: String,
}

fn config(job: &Job) -> Value {
    let mut config = json!({});
    if let Some(service) = &job.service {
        let mut provider = json!({
            "name": "Recipe Box service",
            "package": "@opencode/ai/providers/openai-compatible",
            "settings": { "baseURL": service.base_url },
            "models": {
                job.model.clone(): { "name": job.model, "capabilities": { "tools": true, "input": ["text"], "output": ["text"] } }
            },
        });
        if !service.api_key.is_empty() {
            provider["headers"] = json!({ "Authorization": format!("Bearer {}", service.api_key) });
        }
        config["providers"] = json!({ "recipebox-service": provider });
    }
    config
}

/// One opencode session at a time: tagging and page reading queue up behind each other.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn exe_name() -> &'static str {
    if cfg!(windows) { "opencode.exe" } else { "opencode" }
}

/// Finds the opencode binary. Apps launched from the Dock or Finder don't get the
/// shell's PATH, so the usual install locations are checked as well.
pub fn find_binary() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(home) = &home {
        for rel in [".opencode/bin", ".local/bin", ".npm-global/bin", ".bun/bin"] {
            dirs.push(home.join(rel));
        }
    }
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(exe_name())).find(|p| p.is_file())
}

pub async fn version(binary: &Path) -> Option<String> {
    let output = Command::new(binary).arg("--version").output().await.ok()?;
    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!version.is_empty()).then_some(version)
}

/// opencode marks a session while a turn runs and clears the mark when the turn ends. A job
/// stopped mid-turn (timed out, or ended early by a tool) is killed and keeps the mark, and the
/// next start of the user's background opencode service would run every marked session again,
/// with no app to take its tool calls. The jobs' sessions are in the user's opencode database,
/// so this clears the marks on the sandbox's sessions when it's dropped, after the job's process:
/// the same write opencode makes when a turn ends.
struct ReleaseResume(PathBuf);

impl Drop for ReleaseResume {
    fn drop(&mut self) {
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")));
        let name = std::env::var_os("OPENCODE_DB").unwrap_or_else(|| "opencode.db".into());
        if let Some(data) = data {
            release_resume(&data.join("opencode").join(name), &self.0);
        }
    }
}

fn release_resume(db: &Path, directory: &Path) {
    if !db.is_file() {
        return;
    }
    // An opencode without the mark, or a database that can't be opened: nothing to clear.
    let Ok(conn) = rusqlite::Connection::open(db) else { return };
    let _ = conn.busy_timeout(Duration::from_secs(10));
    let _ = conn.execute(
        "UPDATE session_v2 SET time_suspended = NULL, resume_attempts = 0 \
         WHERE time_suspended IS NOT NULL AND directory = ?1",
        [directory.to_string_lossy()],
    );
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
    let binary = find_binary().ok_or("opencode isn't installed on this computer")?;
    let sandbox = sandbox(data_dir);
    let user_config = data_dir.join("opencode-config/opencode.json");
    let model = match job.service {
        Some(_) => format!("recipebox-service/{}", job.model),
        None => job.model.clone(),
    };
    let _turn = ONE_AT_A_TIME.lock().await;
    // The sandbox holds only this job's files.
    let _ = std::fs::remove_dir_all(&sandbox);
    std::fs::create_dir_all(&sandbox).map_err(|e| e.to_string())?;
    write_files(&sandbox, &job.files)?;
    // opencode's home moves only where it looks for ~/.agents, ~/.opencode, and the like; its
    // data (sessions, logins) and config folders are found apart from it.
    let home = data_dir.join("opencode-home");
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;

    // Declared before the child, so it's dropped after the child is killed.
    let _release = ReleaseResume(sandbox.clone());
    let mut command = Command::new(binary);
    if user_config.is_file() {
        command.env("OPENCODE_CONFIG", &user_config);
    } else {
        // One inherited from the user's shell would bring their setup back in.
        command.env_remove("OPENCODE_CONFIG");
    }
    // --standalone runs a private server instead of the shared background
    // service, so the job reads this config and killing this process on
    // timeout also ends the session.
    command.args(["run", "--standalone", "--agent", &job.agent, "--format", "json", "-m", &model]);
    if let Some(session) = &job.session {
        command.args(["--session", session]);
    }
    let mut child = command
        .env("OPENCODE_CONFIG_CONTENT", config(job).to_string())
        .env("OPENCODE_CONFIG_DIR", agent_dir)
        // Claude Code's instructions and skills are for coding, not recipes.
        .env("OPENCODE_DISABLE_CLAUDE_CODE", "1")
        .env("OPENCODE_TEST_HOME", &home)
        // Without this, opencode walks up from the sandbox to / and loads every .opencode,
        // .agents, and opencode.json on the way.
        .env("OPENCODE_DISABLE_PROJECT_CONFIG", "1")
        .env("RECIPEBOX_TOOL_URL", format!("http://127.0.0.1:{}/tool", crate::server::PORT))
        .env("RECIPEBOX_JOB", &job.id)
        // opencode takes its project folder from PWD when set, which is inherited
        // from whatever launched the app. Keep it in the sandbox.
        .current_dir(&sandbox)
        .env("PWD", &sandbox)
        // The message goes in on stdin: a page's text can pass the limit on the
        // size of a single command-line argument.
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_resume_clears_only_the_sandboxs_marks() {
        let dir = std::env::temp_dir().join(format!("recipebox-release-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("opencode.db");
        release_resume(&db, Path::new("/sandbox")); // no database: nothing to do
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE session_v2 (id TEXT, directory TEXT, time_suspended INTEGER, resume_attempts INTEGER NOT NULL DEFAULT 0);
             INSERT INTO session_v2 VALUES ('job', '/sandbox', 1764000000000, 2), ('theirs', '/elsewhere', 1764000000000, 1);",
        )
        .unwrap();
        release_resume(&db, Path::new("/sandbox"));
        let mark = |id: &str| -> (Option<i64>, i64) {
            conn.query_row("SELECT time_suspended, resume_attempts FROM session_v2 WHERE id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
        };
        assert_eq!(mark("job"), (None, 0));
        assert_eq!(mark("theirs"), (Some(1764000000000), 1));
        drop(conn);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
