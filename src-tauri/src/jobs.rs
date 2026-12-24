//! Runs AI jobs, each a session on the app's opencode server (see opencode.rs), with the
//! model chosen in Settings. Many can run at once.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::opencode::{Address, Opencode};
use crate::tools::Tools;

// Small local models can take several minutes over a page.
const TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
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
#[derive(Serialize, Debug, PartialEq)]
pub struct Ended {
    pub text: String,
    pub session: Option<String>,
}

/// Jobs with files take turns, since they share a folder. opencode loads its setup for every
/// folder it works in, and tells the model the folder's path, so each job having its own
/// would be slow, and services couldn't reuse what they've cached of the instructions.
static FILES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Writes files into the folder, where the model reads them. Each name must be a plain file name.
fn write_files(folder: &Path, files: &HashMap<String, String>) -> Result<(), String> {
    for (name, text) in files {
        let path = folder.join(name);
        if path.parent() != Some(folder) {
            return Err(format!("A job's file must be a plain name, not {name}"));
        }
        std::fs::write(path, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Runs a job to the end and returns the model's closing words and its session. Results
/// arrive through the job's tools, not this text. A tool answer can end the job early;
/// the session is then stopped, and the words and session are empty.
/// `agent_dir` is the app's `.opencode`.
pub async fn run(opencode: &Opencode, tools: &Tools, data_dir: &Path, agent_dir: &Path, job: &Job) -> Result<Ended, String> {
    let _in_use = opencode.keep_for_job();
    let sandbox = data_dir.join("opencode-sandbox");
    let _turn = if job.files.is_empty() { None } else { Some(FILES.lock().await) };
    let folder = sandbox.join(if job.files.is_empty() { "empty" } else { "files" });
    if !job.files.is_empty() {
        // It holds only this job's files.
        let _ = std::fs::remove_dir_all(&folder);
    }
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    write_files(&folder, &job.files)?;

    let server = opencode.address(data_dir, agent_dir, tools).await?;
    let session = match &job.session {
        Some(session) => session.clone(),
        None => {
            let (provider, model) = job.model.split_once('/').ok_or("The model's name has no provider")?;
            let new = json!({ "agent": job.agent, "model": { "providerID": provider, "id": model }, "location": { "directory": folder } });
            let made = server.send(Method::POST, "/api/session", Some(new)).await?;
            made["id"].as_str().ok_or("opencode didn't start a session")?.to_string()
        }
    };
    let running = tools.start(&job.id, &session);
    let ended = tokio::select! {
        ended = tokio::time::timeout(TIMEOUT, converse(&server, &session, &job.message)) => {
            ended.unwrap_or_else(|_| Err("opencode took too long to answer".into())).map(Some)
        }
        _ = running.ended() => Ok(None),
    };
    match ended {
        Ok(Some(text)) => Ok(Ended { text, session: Some(session) }),
        other => {
            // Its closing reply isn't needed. Stopping one that already stopped does nothing.
            let _ = server.send(Method::POST, &format!("/api/session/{session}/interrupt"), None).await;
            other.map(|_| Ended { text: String::new(), session: None })
        }
    }
}

/// Sends the message and waits until the model stops, returning its words.
async fn converse(server: &Address, session: &str, message: &str) -> Result<String, String> {
    let sent = server.send(Method::POST, &format!("/api/session/{session}/prompt"), Some(json!({ "text": message }))).await?;
    let sent = sent["id"].as_str().ok_or("opencode didn't take the message")?;
    loop {
        let began = Instant::now();
        // Returns once the session stops. It can also return before the session has started, or
        // run into the request timeout, so the messages say whether the model is done.
        let _ = server.send(Method::POST, &format!("/api/experimental/session/{session}/wait"), None).await;
        let messages = server.send(Method::GET, &format!("/api/session/{session}/message?order=desc&limit=200"), None).await?;
        if let Some(outcome) = outcome(&messages, sent) {
            return outcome;
        }
        if began.elapsed() < Duration::from_millis(100) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

/// How the model's turn after the message `sent` went, or None while it isn't over.
/// `messages` are newest first.
fn outcome(messages: &Value, sent: &str) -> Option<Result<String, String>> {
    let mut turn: Vec<&Value> = messages.as_array()?.iter().take_while(|m| m["id"] != sent).collect();
    turn.reverse();
    let idle = turn.iter().find(|m| m["type"] == "idle")?;
    if idle["outcome"] != "succeeded" {
        // opencode retries a failed request itself, so this is what stopped it for good.
        let reason = idle["error"]["message"].as_str().or(idle["outcome"].as_str()).unwrap_or("unknown error");
        return Some(Err(format!("opencode: {reason}")));
    }
    let parts = turn.iter().filter(|m| m["type"] == "assistant").filter_map(|m| m["content"].as_array()).flatten();
    Some(Ok(parts.filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};

    #[test]
    fn a_turn_is_read_from_the_messages_after_the_one_sent() {
        let idle = |outcome: &str| json!({ "id": "i", "type": "idle", "outcome": outcome });
        let user = json!({ "id": "sent", "type": "user", "text": "Hello" });
        let reply = json!({ "id": "a", "type": "assistant", "content": [{ "type": "reasoning", "text": "Hm" }, { "type": "text", "text": "Done." }] });
        let earlier = json!({ "id": "b", "type": "assistant", "content": [{ "type": "text", "text": "Earlier." }] });
        assert_eq!(outcome(&json!([idle("succeeded"), reply, user, idle("succeeded"), earlier]), "sent"), Some(Ok("Done.".into())));
        // Still running, or not started: an earlier turn's end doesn't count.
        assert_eq!(outcome(&json!([reply, user, idle("succeeded")]), "sent"), None);
        assert_eq!(outcome(&json!([user]), "sent"), None);
        let failed = json!({ "id": "i", "type": "idle", "outcome": "failed", "error": { "type": "auth", "message": "Sign in again" } });
        assert_eq!(outcome(&json!([failed, user]), "sent"), Some(Err("opencode: Sign in again".into())));
    }

    #[test]
    fn files_stay_in_their_folder() {
        let folder = std::env::temp_dir().join(format!("recipebox-files-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = |name: &str| HashMap::from([(name.to_string(), "text".to_string())]);
        assert!(write_files(&folder, &file("page.md")).is_ok());
        assert!(write_files(&folder, &file("../page.md")).is_err());
        assert!(write_files(&folder, &file("/tmp/page.md")).is_err());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Runs jobs on the real opencode, which `install.rs` downloads unless RB_OPENCODE is a
    /// folder of versions that has it. A made-up AI service answers, so no model is asked anything:
    /// `cargo test -- --ignored --nocapture real_opencode`.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "runs opencode"]
    async fn real_opencode_runs_jobs_at_once() {
        const JOBS: usize = 8;
        let data = std::env::temp_dir().join(format!("recipebox-jobs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(data.join("opencode")).unwrap();
        if let Some(versions) = std::env::var_os("RB_OPENCODE") {
            #[cfg(unix)]
            std::os::unix::fs::symlink(versions, data.join("opencode/versions")).unwrap();
        }

        // The AI service. A recipe is answered with a call to set_tags, once every job's request
        // has arrived; a page is read with the read tool, then answered in words.
        let service = Arc::new(tiny_http::Server::http("127.0.0.1:0").unwrap());
        let url = format!("http://{}/v1", service.server_addr());
        let asked = Arc::new(StdMutex::new(Vec::<Value>::new()));
        let together = Arc::new(std::sync::Barrier::new(JOBS));
        for _ in 0..JOBS * 2 {
            let (service, asked, together) = (service.clone(), asked.clone(), together.clone());
            std::thread::spawn(move || {
                while let Ok(mut request) = service.recv() {
                    let Ok(body) = serde_json::from_reader::<_, Value>(request.as_reader()) else {
                        let _ = request.respond(tiny_http::Response::from_string(r#"{"object":"list","data":[]}"#));
                        continue;
                    };
                    let last = body["messages"].as_array().unwrap().last().unwrap().clone();
                    let text = last["content"].as_str().map(String::from).unwrap_or_else(|| last["content"].to_string());
                    asked.lock().unwrap().push(body);
                    let tool = |name: &str, arguments: Value| json!({ "role": "assistant", "tool_calls": [{ "index": 0, "id": "call_1", "type": "function", "function": { "name": name, "arguments": arguments.to_string() } }] });
                    let (delta, finish) = if text.contains("Refuse this") {
                        let _ = request.respond(tiny_http::Response::from_string(r#"{"error":{"message":"That key was revoked"}}"#).with_status_code(401));
                        continue;
                    } else if last["role"] == "tool" {
                        (json!({ "role": "assistant", "content": format!("It says: {text}") }), "stop")
                    } else if let Some(recipe) = text.split("Recipe ").nth(1) {
                        together.wait();
                        (tool("set_tags", json!({ "tags": [recipe.split_whitespace().next()] })), "tool_calls")
                    } else if text.contains("Read the page") {
                        (tool("read", json!({ "path": "page.md" })), "tool_calls")
                    } else {
                        (json!({ "role": "assistant", "content": "You're welcome." }), "stop")
                    };
                    let chunk = |delta: Value, finish: Value| format!("data: {}\n\n", json!({ "id": "x", "object": "chat.completion.chunk", "created": 0, "model": "m", "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] }));
                    let stream = chunk(delta, Value::Null) + &chunk(json!({}), json!(finish)) + "data: [DONE]\n\n";
                    let header = tiny_http::Header::from_bytes("Content-Type", "text/event-stream").unwrap();
                    let _ = request.respond(tiny_http::Response::from_string(stream).with_header(header));
                }
            });
        }
        std::fs::create_dir_all(data.join("opencode-config")).unwrap();
        let config = json!({ "providers": { "madeup": { "name": "Made up", "package": "@opencode/ai/providers/openai-compatible", "settings": { "baseURL": url },
            "models": { "m": { "name": "M", "limit": { "context": 100000, "output": 1000 }, "capabilities": { "tools": true, "input": ["text"], "output": ["text"] } } } } } });
        std::fs::write(data.join("opencode-config/opencode.json"), config.to_string()).unwrap();

        // The app's side of the tools: set_tags ends its job.
        let endpoint = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let mut tools = Tools::default();
        tools.url = format!("http://{}/tool", endpoint.server_addr());
        let tools = Arc::new(tools);
        let tagged = Arc::new(StdMutex::new(HashMap::<String, String>::new()));
        {
            let (tools, tagged) = (tools.clone(), tagged.clone());
            std::thread::spawn(move || {
                while let Ok(mut request) = endpoint.recv() {
                    let key = request.headers().iter().find(|h| h.field.equiv("Authorization")).map(|h| h.value.as_str().replace("Bearer ", ""));
                    let call: Value = serde_json::from_reader(request.as_reader()).unwrap();
                    let (job, end) = tools.job(key.as_deref(), call["session"].as_str().unwrap()).unwrap();
                    tagged.lock().unwrap().insert(job, call["arguments"]["tags"][0].as_str().unwrap().to_string());
                    end.notify_one();
                    let _ = request.respond(tiny_http::Response::from_string(r#"{"text":"Saved"}"#));
                }
            });
        }

        let agents = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.opencode");
        let opencode = Opencode::default();
        let job = |id: &str, agent: &str, message: String| Job { id: id.into(), model: "madeup/m".into(), agent: agent.into(), message, files: HashMap::new(), session: None };
        let run_job = |job: Job| {
            let (opencode, tools, data, agents) = (opencode.clone(), tools.clone(), data.clone(), agents.clone());
            tokio::spawn(async move { run(&opencode, &tools, &data, &agents, &job).await })
        };

        let began = Instant::now();
        let jobs: Vec<_> = (0..JOBS).map(|i| run_job(job(&format!("job{i}"), "recipebox-tagger", format!("Recipe number{i} for tags")))).collect();
        for job in jobs {
            let ended = tokio::time::timeout(Duration::from_secs(60), job).await.expect("the jobs didn't all run at once").unwrap();
            assert_eq!(ended, Ok(Ended { text: String::new(), session: None }));
        }
        println!("{JOBS} jobs at once took {:?}", began.elapsed());
        let expected: HashMap<_, _> = (0..JOBS).map(|i| (format!("job{i}"), format!("number{i}"))).collect();
        assert_eq!(*tagged.lock().unwrap(), expected);
        println!("Requests to the AI service: {}", asked.lock().unwrap().len());

        // A page: its file is there to read, and the same session takes another message.
        let mut page = job("page", "recipebox-reader", "Read the page".into());
        page.files.insert("page.md".into(), "Grandma's cream pie".into());
        let ended = run_job(page).await.unwrap().unwrap();
        assert!(ended.text.contains("Grandma's cream pie"), "{}", ended.text);
        let mut more = job("more", "recipebox-reader", "Thanks".into());
        more.session = ended.session.clone();
        assert_eq!(run_job(more).await.unwrap(), Ok(Ended { text: "You're welcome.".into(), session: ended.session }));

        // A refusal says why.
        let refused = run_job(job("refused", "recipebox-tagger", "Refuse this".into())).await.unwrap();
        println!("{refused:?}");
        assert!(refused.unwrap_err().contains("That key was revoked"));

        // No job is left looking unfinished.
        let db = rusqlite::Connection::open(data.join("opencode/data/opencode/opencode.db")).unwrap();
        let unfinished: i64 = db.query_row("SELECT COUNT(*) FROM session_v2 WHERE time_suspended IS NOT NULL", [], |r| r.get(0)).unwrap();
        assert_eq!(unfinished, 0);
        drop(opencode);
        std::fs::remove_dir_all(&data).unwrap();
    }
}
