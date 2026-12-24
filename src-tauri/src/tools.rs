//! Calls to the AI's tools. Recipe Box's opencode plugin (.opencode/plugin/recipebox.ts)
//! declares the tools and posts each call to /tool on the extension server's port
//! (see server.rs).
//!
//! The frontend does the work: a tool call arrives here, goes to the frontend as an
//! `ai-tool-call` event, and the answer comes back through `resolve_tool_call`.
//! A call names its opencode session, which says which running job it's for, and carries a
//! key that only the app's opencode server is given.
//!
//! An answer can also end its job: once a tool has the answer it asked for, the
//! model's closing reply is only a wait, so the job stops there (see jobs.rs).

use std::collections::HashMap;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use crate::AppState;

const CALL_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    text: String,
    /// The answer is complete, so the job can stop without the model's closing reply.
    #[serde(default)]
    end_job: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ToolCall {
    job: String,
    call: String,
    name: String,
    arguments: Value,
}

pub struct Tools {
    /// Where opencode's plugin sends calls, and the key it sends with them.
    pub url: String,
    pub key: String,
    waiting: Mutex<HashMap<String, mpsc::Sender<ToolResult>>>,
    /// The running jobs, by session.
    jobs: Mutex<HashMap<String, Entry>>,
}

struct Entry {
    job: String,
    end: Arc<Notify>,
}

impl Default for Tools {
    fn default() -> Self {
        Tools { url: format!("http://127.0.0.1:{}/tool", crate::server::PORT), key: uuid::Uuid::new_v4().simple().to_string(), waiting: Default::default(), jobs: Default::default() }
    }
}

/// A job whose tool calls are answered until this is dropped.
pub struct Running<'a> {
    tools: &'a Tools,
    session: String,
    end: Arc<Notify>,
}

impl Running<'_> {
    /// Waits until an answer ends the job.
    pub async fn ended(&self) {
        self.end.notified().await;
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.tools.jobs.lock().unwrap().remove(&self.session);
    }
}

impl Tools {
    /// Answers the session's tool calls for this job.
    pub fn start(&self, job: &str, session: &str) -> Running<'_> {
        let end = Arc::new(Notify::new());
        self.jobs.lock().unwrap().insert(session.to_string(), Entry { job: job.to_string(), end: end.clone() });
        Running { tools: self, session: session.to_string(), end }
    }

    /// The running job a call is for, and what ends it.
    pub fn job(&self, key: Option<&str>, session: &str) -> Result<(String, Arc<Notify>), String> {
        if key != Some(self.key.as_str()) {
            return Err("Only Recipe Box's own opencode can use its tools".into());
        }
        let jobs = self.jobs.lock().unwrap();
        let entry = jobs.get(session).ok_or("No AI job is running in this session")?;
        Ok((entry.job.clone(), entry.end.clone()))
    }

    pub fn resolve(&self, call: &str, result: ToolResult) {
        if let Some(tx) = self.waiting.lock().unwrap().remove(call) {
            let _ = tx.send(result);
        }
    }
}

#[derive(Deserialize)]
pub struct CallRequest {
    session: String,
    name: String,
    #[serde(default)]
    arguments: Value,
}

/// Runs one tool call from the opencode plugin.
pub fn call(app: &AppHandle, key: Option<&str>, request: CallRequest) -> Result<String, String> {
    let tools = &app.state::<AppState>().tools;
    let (job, end) = tools.job(key, &request.session)?;
    let call = ToolCall { job, call: uuid::Uuid::new_v4().to_string(), name: request.name, arguments: request.arguments };
    let result = run_tool(app, call);
    if result.end_job {
        end.notify_one();
    }
    Ok(result.text)
}

fn run_tool(app: &AppHandle, call: ToolCall) -> ToolResult {
    let tools = &app.state::<AppState>().tools;
    let (tx, rx) = mpsc::channel();
    tools.waiting.lock().unwrap().insert(call.call.clone(), tx);
    let id = call.call.clone();
    if app.emit("ai-tool-call", call).is_err() {
        tools.waiting.lock().unwrap().remove(&id);
        return ToolResult { text: "Recipe Box couldn't run the tool".into(), end_job: false };
    }
    match rx.recv_timeout(CALL_TIMEOUT) {
        Ok(result) => result,
        Err(_) => {
            tools.waiting.lock().unwrap().remove(&id);
            ToolResult { text: "Recipe Box didn't answer in time".into(), end_job: false }
        }
    }
}
