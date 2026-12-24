//! The accounts and models in Settings. opencode knows how to sign in to each AI service and
//! which models it has, so Settings asks a private opencode server for both. The server runs
//! while the AI settings are open: it also receives the browser's answer when someone signs in.
//! opencode saves the sign-ins in the app's data folder, where the jobs find them.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use reqwest::Method;
use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, ChildStdout};
use tokio::sync::Mutex;

const START_TIMEOUT: Duration = Duration::from_secs(30);
/// A new server lists nothing until its plugins have loaded. opencode's own commands wait this long too.
const PLUGINS_TIMEOUT: Duration = Duration::from_secs(5);

struct Server {
    // Stops when dropped, and when the app quits, since the server ends once its stdin closes.
    child: Child,
    /// Held open so the server can still write to it.
    _stdout: BufReader<ChildStdout>,
    address: Address,
}

#[derive(Clone)]
struct Address {
    url: String,
    password: String,
}

#[derive(Default)]
pub struct Accounts(Mutex<Option<Server>>);

/// A model that can do the app's jobs.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    /// opencode's name for it: the provider, a slash, and the model.
    id: String,
    name: String,
    provider: String,
    /// The service whose sign-in it uses.
    integration: Option<String>,
}

impl Accounts {
    /// Asks opencode's API about accounts. Only the requests Settings needs are let through:
    /// others would hand saved keys to the window, or run things.
    pub async fn request(&self, data_dir: &Path, agent_dir: &Path, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
        if !allowed(method, path) {
            return Err(format!("Not allowed: {method} {path}"));
        }
        let address = self.address(data_dir, agent_dir).await?;
        let method = Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        send(&address, method, path, body).await
    }

    /// The models that can be used now, with the signed-in accounts or without one.
    pub async fn models(&self, data_dir: &Path, agent_dir: &Path) -> Result<Vec<Model>, String> {
        let address = self.address(data_dir, agent_dir).await?;
        let models = send(&address, Method::GET, "/api/model", None).await?;
        let providers = send(&address, Method::GET, "/api/provider", None).await?;
        Ok(usable(&models, &providers))
    }

    pub async fn close(&self) {
        self.0.lock().await.take();
    }

    /// The running server's address, starting it if needed.
    async fn address(&self, data_dir: &Path, agent_dir: &Path) -> Result<Address, String> {
        let mut server = self.0.lock().await;
        if let Some(running) = server.as_mut()
            && matches!(running.child.try_wait(), Ok(None))
        {
            return Ok(running.address.clone());
        }
        let started = start(data_dir, agent_dir).await?;
        let address = started.address.clone();
        *server = Some(started);
        Ok(address)
    }
}

async fn start(data_dir: &Path, agent_dir: &Path) -> Result<Server, String> {
    let binary = crate::install::ensure(data_dir, |_| {}).await?;
    let home = data_dir.join("opencode/accounts-home");
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let password = uuid::Uuid::new_v4().simple().to_string();
    // A file, since a pipe that nobody reads would fill up and stop the server.
    let errors = data_dir.join("opencode/accounts-errors.log");
    let errors_file = std::fs::File::create(&errors).map_err(|e| e.to_string())?;
    let mut child = crate::opencode::command(&binary, data_dir, agent_dir, &home, &home)
        .args(["serve", "--stdio"])
        .env("OPENCODE_PASSWORD", &password)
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
            let plugins = send(&address, Method::GET, "/api/plugin", None).await;
            if plugins.is_ok_and(|p| p.as_array().is_some_and(|p| !p.is_empty())) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    Ok(Server { child, _stdout: stdout, address })
}

async fn send(address: &Address, method: Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let failed = |e: reqwest::Error| format!("opencode didn't answer ({})", e.without_url());
    let client = reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(60)).build().map_err(failed)?;
    let mut request = client.request(method, format!("{}{path}", address.url)).basic_auth("opencode", Some(&address.password));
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

fn allowed(method: &str, path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    let plain = |part: &str| !part.is_empty() && part != "." && part != ".." && !part.contains(['?', '#', '\\']);
    if !parts.iter().skip(1).all(|part| plain(part)) {
        return false;
    }
    matches!(
        (method, parts.as_slice()),
        ("GET", ["", "api", "integration"])
            | ("POST", ["", "api", "integration", _, "connect", "key" | "oauth"])
            | ("GET" | "DELETE", ["", "api", "integration", _, "connect", "oauth", _])
            | ("POST", ["", "api", "integration", _, "connect", "oauth", _, "complete"])
            | ("DELETE", ["", "api", "credential", _])
    )
}

/// The app's jobs work through tools, so a model has to be able to call them. Models that are
/// another one served faster or slower are left out, as opencode does in its own list.
fn usable(models: &Value, providers: &Value) -> Vec<Model> {
    let empty = Vec::new();
    let providers = providers.as_array().unwrap_or(&empty);
    let mut usable: Vec<Model> = models
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .filter(|m| m["capabilities"]["tools"] == true && m["enabled"] != false && m["status"] != "deprecated")
        .filter(|m| m["experimental"]["speed"].is_null())
        .filter_map(|m| {
            let (id, provider_id) = (m["id"].as_str()?, m["providerID"].as_str()?);
            let provider = providers.iter().find(|p| p["id"] == provider_id);
            Some(Model {
                id: format!("{provider_id}/{id}"),
                name: m["name"].as_str().unwrap_or(id).to_string(),
                provider: provider.and_then(|p| p["name"].as_str()).unwrap_or(provider_id).to_string(),
                integration: provider.and_then(|p| p["integrationID"].as_str()).map(String::from),
            })
        })
        .collect();
    // Each provider's models stay in opencode's order, which is by release date.
    usable.sort_by_key(|m| m.provider.to_lowercase());
    usable
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_requests_settings_makes_are_allowed() {
        assert!(allowed("GET", "/api/integration"));
        assert!(allowed("POST", "/api/integration/openai/connect/key"));
        assert!(allowed("GET", "/api/integration/openai/connect/oauth/con_1"));
        assert!(allowed("POST", "/api/integration/openai/connect/oauth/con_1/complete"));
        assert!(allowed("DELETE", "/api/credential/cred_1"));
        assert!(!allowed("GET", "/api/credential"));
        assert!(!allowed("GET", "/api/credential/cred_1"));
        assert!(!allowed("POST", "/api/session"));
        assert!(!allowed("POST", "/api/integration/x/connect/command"));
        assert!(!allowed("DELETE", "/api/credential/.."));
        assert!(!allowed("DELETE", "/api/credential/x?y=1"));
        assert!(!allowed("GET", "//elsewhere/api/integration"));
    }

    #[test]
    fn models_that_can_do_the_jobs() {
        let model = |provider: &str, id: &str, extra: Value| {
            let mut model = json!({ "id": id, "providerID": provider, "name": id.to_uppercase(), "enabled": true, "status": "active", "capabilities": { "tools": true } });
            for (key, value) in extra.as_object().unwrap() {
                model[key] = value.clone();
            }
            model
        };
        let models = json!([
            model("zen", "new", json!({})),
            model("acme", "chat", json!({})),
            model("acme", "chat-fast", json!({ "experimental": { "speed": { "base": "chat" } } })),
            model("acme", "no-tools", json!({ "capabilities": { "tools": false } })),
            model("acme", "gone", json!({ "status": "deprecated" })),
            model("zen", "old", json!({ "headers": { "Authorization": "secret" } })),
        ]);
        let providers = json!([{ "id": "acme", "name": "Acme", "integrationID": "acme-login" }, { "id": "zen", "name": "Zen" }]);
        let usable = usable(&models, &providers);
        let ids: Vec<&str> = usable.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["acme/chat", "zen/new", "zen/old"]);
        assert_eq!(
            usable[0],
            Model { id: "acme/chat".into(), name: "CHAT".into(), provider: "Acme".into(), integration: Some("acme-login".into()) }
        );
    }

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
        let answer = Accounts::default().models(&data, &data).await;
        std::fs::remove_dir_all(&data).unwrap();
        assert_eq!(answer, Err("opencode didn't start (Error: permission denied)".into()));
    }

    /// Checks the requests against the real opencode, which `install.rs` downloads unless
    /// RB_DATA_DIR has it already. No model is asked anything:
    /// `cargo test -- --ignored --nocapture real_opencode`.
    #[tokio::test]
    #[ignore = "runs opencode"]
    async fn real_opencode() {
        let temp = std::env::temp_dir().join(format!("recipebox-accounts-{}", uuid::Uuid::new_v4()));
        let data = std::env::var_os("RB_DATA_DIR").map_or(temp, std::path::PathBuf::from);
        let agents = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.opencode");
        let accounts = Accounts::default();
        let ask = |method: &'static str, path: String, body: Option<Value>| {
            let (accounts, data, agents) = (&accounts, &data, &agents);
            async move { accounts.request(data, agents, method, &path, body).await }
        };
        let services = ask("GET", "/api/integration".into(), None).await.unwrap();
        println!("{} services", services.as_array().unwrap().len());
        let before = accounts.models(&data, &agents).await.unwrap();
        println!("Without an account: {:#?}", before.iter().map(|m| &m.id).collect::<Vec<_>>());

        ask("POST", "/api/integration/mistral/connect/key".into(), Some(json!({ "key": "made-up" }))).await.unwrap();
        let started = std::time::Instant::now();
        let listed = loop {
            let models = accounts.models(&data, &agents).await.unwrap();
            if let Some(model) = models.into_iter().find(|m| m.integration.as_deref() == Some("mistral")) {
                break model;
            }
            assert!(started.elapsed() < Duration::from_secs(8), "the new account's models were never listed");
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        println!("{listed:?} was listed after {:?}", started.elapsed());

        // The sign-in is kept for the next server, which is how a job finds it.
        accounts.close().await;
        let services = ask("GET", "/api/integration".into(), None).await.unwrap();
        let mistral = services.as_array().unwrap().iter().find(|s| s["id"] == "mistral").unwrap();
        println!("Kept: {}", mistral["connections"]);
        let credential = mistral["connections"][0]["id"].as_str().unwrap();
        ask("DELETE", format!("/api/credential/{credential}"), None).await.unwrap();
        let services = ask("GET", "/api/integration".into(), None).await.unwrap();
        let mistral = services.as_array().unwrap().iter().find(|s| s["id"] == "mistral").unwrap();
        assert_eq!(mistral["connections"], json!([]));

        let openai = services.as_array().unwrap().iter().find(|s| s["id"] == "openai").unwrap();
        let method = openai["methods"].as_array().unwrap().iter().find(|m| m["type"] == "oauth").unwrap();
        let attempt = ask("POST", "/api/integration/openai/connect/oauth".into(), Some(json!({ "methodID": method["id"] }))).await.unwrap();
        println!("Attempt: {} {} {}", attempt["mode"], attempt["paste"], attempt["instructions"]);
        assert!(attempt["url"].as_str().unwrap().starts_with("https://"));
        let path = format!("/api/integration/openai/connect/oauth/{}", attempt["attemptID"].as_str().unwrap());
        assert_eq!(ask("GET", path.clone(), None).await.unwrap()["status"], "pending");
        ask("DELETE", path.clone(), None).await.unwrap();
        println!("After canceling: {:?}", ask("GET", path, None).await);
        println!("A bad form: {:?}", ask("POST", "/api/integration/azure/connect/key".into(), Some(json!({ "key": "made-up" }))).await);
    }
}
