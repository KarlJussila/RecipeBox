//! The accounts and models in Settings. opencode knows how to sign in to each AI service and
//! which models it has, so Settings asks the app's opencode server for both. The server also
//! receives the browser's answer when someone signs in, and saves the sign-ins in the app's
//! data folder.

use reqwest::Method;
use serde::Serialize;
use serde_json::Value;

use crate::opencode::Address;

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

/// Asks opencode's API about accounts. Only the requests Settings needs are let through:
/// others would hand saved keys to the window, or run things.
pub async fn request(opencode: &Address, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    if !allowed(method, path) {
        return Err(format!("Not allowed: {method} {path}"));
    }
    let method = Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    opencode.send(method, path, body).await
}

/// The models that can be used now, with the signed-in accounts or without one.
pub async fn models(opencode: &Address) -> Result<Vec<Model>, String> {
    let models = opencode.send(Method::GET, "/api/model", None).await?;
    let providers = opencode.send(Method::GET, "/api/provider", None).await?;
    Ok(usable(&models, &providers))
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
    use crate::opencode::Opencode;
    use crate::tools::Tools;
    use serde_json::json;
    use std::path::Path;
    use std::time::Duration;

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

    /// Checks the requests against the real opencode, which `install.rs` downloads unless
    /// RB_DATA_DIR has it already. No model is asked anything:
    /// `cargo test -- --ignored --nocapture real_opencode`.
    #[tokio::test]
    #[ignore = "runs opencode"]
    async fn real_opencode() {
        let temp = std::env::temp_dir().join(format!("recipebox-accounts-{}", uuid::Uuid::new_v4()));
        let data = std::env::var_os("RB_DATA_DIR").map_or(temp, std::path::PathBuf::from);
        let agents = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.opencode");
        let (opencode, tools) = (Opencode::default(), Tools::default());
        let server = opencode.address(&data, &agents, &tools).await.unwrap();
        let ask = |method: &'static str, path: String, body: Option<Value>| {
            let server = &server;
            async move { request(server, method, &path, body).await }
        };
        let services = ask("GET", "/api/integration".into(), None).await.unwrap();
        println!("{} services", services.as_array().unwrap().len());
        let before = models(&server).await.unwrap();
        println!("Without an account: {:#?}", before.iter().map(|m| &m.id).collect::<Vec<_>>());

        ask("POST", "/api/integration/mistral/connect/key".into(), Some(json!({ "key": "made-up" }))).await.unwrap();
        let started = std::time::Instant::now();
        let listed = loop {
            let models = models(&server).await.unwrap();
            if let Some(model) = models.into_iter().find(|m| m.integration.as_deref() == Some("mistral")) {
                break model;
            }
            assert!(started.elapsed() < Duration::from_secs(8), "the new account's models were never listed");
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        println!("{listed:?} was listed after {:?}", started.elapsed());

        // The sign-in is kept for the next server.
        drop(opencode);
        let opencode = Opencode::default();
        let server = opencode.address(&data, &agents, &tools).await.unwrap();
        let ask = |method: &'static str, path: String, body: Option<Value>| {
            let server = &server;
            async move { request(server, method, &path, body).await }
        };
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
