use crate::config::{ModelConfig, ProviderConfig};
use futures_util::StreamExt;
use parking_lot::Mutex;
use reqwest::{Client, Proxy};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::task::AbortHandle;

pub struct LlmManager {
    active_streams: Mutex<HashMap<String, AbortHandle>>,
}

impl LlmManager {
    pub fn new() -> Self {
        Self {
            active_streams: Mutex::new(HashMap::new()),
        }
    }

    pub fn cancel(&self, session_id: &str) {
        if let Some(handle) = self.active_streams.lock().remove(session_id) {
            handle.abort();
        }
    }

    pub fn insert(&self, session_id: String, handle: AbortHandle) {
        if let Some(prev) = self.active_streams.lock().insert(session_id, handle) {
            prev.abort();
        }
    }

    pub fn remove(&self, session_id: &str) {
        self.active_streams.lock().remove(session_id);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmChunkEvent {
    pub session_id: String,
    pub delta: String,
    pub reasoning_delta: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmDoneEvent {
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmErrorEvent {
    pub session_id: String,
    pub message: String,
}

pub fn build_http_client(proxy_url: &str) -> Result<Client, String> {
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(180));

    let trimmed = proxy_url.trim();
    if !trimmed.is_empty() {
        let proxy = Proxy::all(trimmed).map_err(|e| format!("Invalid proxy URL: {e}"))?;
        builder = builder.proxy(proxy);
    }

    builder
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))
}

fn resolve_openai_url(api_host: &str, suffix: &str) -> String {
    let host = api_host.trim();
    if host.ends_with('#') {
        return host.trim_end_matches('#').to_string();
    }
    let clean = host.trim_end_matches('/');
    if clean.ends_with("/v1") || clean.ends_with("/v4") || clean.contains("/v1/") {
        format!("{clean}{suffix}")
    } else {
        format!("{clean}/v1{suffix}")
    }
}

fn resolve_anthropic_url(api_host: &str) -> String {
    let host = api_host.trim();
    if host.ends_with('#') {
        return host.trim_end_matches('#').to_string();
    }
    let clean = host.trim_end_matches('/');
    if clean.ends_with("/v1") {
        format!("{clean}/messages")
    } else {
        format!("{clean}/v1/messages")
    }
}

fn resolve_gemini_stream_url(api_host: &str, model_id: &str, api_key: &str) -> String {
    let clean = api_host.trim().trim_end_matches('/').trim_end_matches('#');
    let base = if clean.ends_with("/v1beta") {
        clean.to_string()
    } else {
        format!("{clean}/v1beta")
    };
    format!("{base}/models/{model_id}:streamGenerateContent?alt=sse&key={api_key}")
}

fn resolve_gemini_models_url(api_host: &str, api_key: &str) -> String {
    let clean = api_host.trim().trim_end_matches('/').trim_end_matches('#');
    let base = if clean.ends_with("/v1beta") {
        clean.to_string()
    } else {
        format!("{clean}/v1beta")
    };
    format!("{base}/models?key={api_key}")
}

pub async fn stream_chat(
    app: AppHandle,
    session_id: String,
    provider: ProviderConfig,
    model_id: String,
    system_prompt: Option<String>,
    messages: Vec<ChatMessage>,
    proxy_url: String,
) {
    let res = run_stream(
        &app,
        &session_id,
        &provider,
        &model_id,
        system_prompt.as_deref(),
        &messages,
        &proxy_url,
    )
    .await;

    if let Err(err) = res {
        let _ = app.emit_to(
            "action",
            "llm:error",
            LlmErrorEvent {
                session_id: session_id.clone(),
                message: err,
            },
        );
    } else {
        let _ = app.emit_to(
            "action",
            "llm:done",
            LlmDoneEvent {
                session_id: session_id.clone(),
            },
        );
    }
}

async fn run_stream(
    app: &AppHandle,
    session_id: &str,
    provider: &ProviderConfig,
    model_id: &str,
    system_prompt: Option<&str>,
    messages: &[ChatMessage],
    proxy_url: &str,
) -> Result<(), String> {
    let client = build_http_client(proxy_url)?;
    let ptype = provider.provider_type.as_str();

    let response = match ptype {
        "anthropic" => {
            let url = resolve_anthropic_url(&provider.api_host);
            let mut body = json!({
                "model": model_id,
                "max_tokens": 4096,
                "stream": true,
                "messages": messages,
            });
            if let Some(sys) = system_prompt {
                if !sys.trim().is_empty() {
                    body["system"] = json!(sys);
                }
            }
            client
                .post(&url)
                .header("x-api-key", provider.api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .header("content-type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
        "gemini" => {
            let url = resolve_gemini_stream_url(&provider.api_host, model_id, provider.api_key.trim());
            let contents: Vec<Value> = messages
                .iter()
                .map(|m| {
                    let role = if m.role == "assistant" { "model" } else { "user" };
                    json!({
                        "role": role,
                        "parts": [{ "text": m.content }]
                    })
                })
                .collect();
            let mut body = json!({ "contents": contents });
            if let Some(sys) = system_prompt {
                if !sys.trim().is_empty() {
                    body["systemInstruction"] = json!({
                        "parts": [{ "text": sys }]
                    });
                }
            }
            client
                .post(&url)
                .header("content-type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
        _ => {
            let url = resolve_openai_url(&provider.api_host, "/chat/completions");
            let mut full_msgs = Vec::new();
            if let Some(sys) = system_prompt {
                if !sys.trim().is_empty() {
                    full_msgs.push(json!({ "role": "system", "content": sys }));
                }
            }
            for m in messages {
                full_msgs.push(json!({ "role": m.role, "content": m.content }));
            }
            let body = json!({
                "model": model_id,
                "messages": full_msgs,
                "stream": true,
            });
            let mut req = client
                .post(&url)
                .header("content-type", "application/json")
                .json(&body);
            if !provider.api_key.trim().is_empty() {
                req = req.bearer_auth(provider.api_key.trim());
            }
            req.send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!("HTTP {status}: {text}"));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Stream read error: {e}"))?;
        let text = String::from_utf8_lossy(&chunk);
        buffer.push_str(&text);

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim_end_matches('\r').to_string();
            buffer.drain(..=pos);

            if line.is_empty() || line.starts_with(':') || line.starts_with("event:") {
                continue;
            }
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                return Ok(());
            }

            if let Ok(val) = serde_json::from_str::<Value>(data) {
                let (delta, reasoning) = extract_delta(ptype, &val);
                if !delta.is_empty() || !reasoning.is_empty() {
                    let _ = app.emit_to(
                        "action",
                        "llm:chunk",
                        LlmChunkEvent {
                            session_id: session_id.to_string(),
                            delta,
                            reasoning_delta: reasoning,
                        },
                    );
                }
            }
        }
    }

    Ok(())
}

fn extract_delta(provider_type: &str, val: &Value) -> (String, String) {
    match provider_type {
        "anthropic" => {
            if val.get("type").and_then(|v| v.as_str()) == Some("content_block_delta") {
                if let Some(delta) = val.get("delta") {
                    let dtype = delta.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if dtype == "text_delta" {
                        let t = delta.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        return (t.to_string(), String::new());
                    }
                    if dtype == "thinking_delta" {
                        let t = delta.get("thinking").and_then(|v| v.as_str()).unwrap_or("");
                        return (String::new(), t.to_string());
                    }
                }
            }
            (String::new(), String::new())
        }
        "gemini" => {
            let mut text = String::new();
            if let Some(parts) = val
                .pointer("/candidates/0/content/parts")
                .and_then(|v| v.as_array())
            {
                for part in parts {
                    if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
                        text.push_str(t);
                    }
                }
            }
            (text, String::new())
        }
        _ => {
            let delta = val.pointer("/choices/0/delta");
            let content = delta
                .and_then(|d| d.get("content"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let reasoning = delta
                .and_then(|d| d.get("reasoning_content").or_else(|| d.get("reasoning")))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            (content, reasoning)
        }
    }
}

pub async fn fetch_models(
    provider: ProviderConfig,
    proxy_url: String,
) -> Result<Vec<ModelConfig>, String> {
    let client = build_http_client(&proxy_url)?;
    match provider.provider_type.as_str() {
        "anthropic" => Ok(vec![
            ModelConfig {
                id: "claude-sonnet-4-20250514".to_string(),
                name: "Claude Sonnet 4".to_string(),
            },
            ModelConfig {
                id: "claude-3-7-sonnet-20250219".to_string(),
                name: "Claude 3.7 Sonnet".to_string(),
            },
            ModelConfig {
                id: "claude-3-5-haiku-20241022".to_string(),
                name: "Claude 3.5 Haiku".to_string(),
            },
        ]),
        "gemini" => {
            let url = resolve_gemini_models_url(&provider.api_host, provider.api_key.trim());
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| format!("Failed to fetch Gemini models: {e}"))?;
            if !resp.status().is_success() {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                return Err(format!("HTTP {status}: {text}"));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("Invalid JSON response: {e}"))?;
            let mut out = Vec::new();
            if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                        let id = name.strip_prefix("models/").unwrap_or(name).to_string();
                        let display = item
                            .get("displayName")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&id)
                            .to_string();
                        out.push(ModelConfig { id, name: display });
                    }
                }
            }
            Ok(out)
        }
        _ => {
            let url = resolve_openai_url(&provider.api_host, "/models");
            let mut req = client.get(&url);
            if !provider.api_key.trim().is_empty() {
                req = req.bearer_auth(provider.api_key.trim());
            }
            let resp = req
                .send()
                .await
                .map_err(|e| format!("Failed to fetch models: {e}"))?;
            if !resp.status().is_success() {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                return Err(format!("HTTP {status}: {text}"));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("Invalid JSON response: {e}"))?;
            let mut out = Vec::new();
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        out.push(ModelConfig {
                            id: id.to_string(),
                            name: id.to_string(),
                        });
                    }
                }
            }
            out.sort_by(|a, b| a.id.cmp(&b.id));
            Ok(out)
        }
    }
}

pub async fn test_connection(
    provider: ProviderConfig,
    model_id: String,
    proxy_url: String,
) -> Result<String, String> {
    let client = build_http_client(&proxy_url)?;
    let chosen_model = if model_id.trim().is_empty() {
        provider
            .models
            .first()
            .map(|m| m.id.clone())
            .unwrap_or_else(|| "gpt-4o-mini".to_string())
    } else {
        model_id
    };

    let resp = match provider.provider_type.as_str() {
        "anthropic" => {
            let url = resolve_anthropic_url(&provider.api_host);
            client
                .post(&url)
                .header("x-api-key", provider.api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": chosen_model,
                    "max_tokens": 16,
                    "messages": [{ "role": "user", "content": "hi" }]
                }))
                .send()
                .await
                .map_err(|e| format!("Connection failed: {e}"))?
        }
        "gemini" => {
            let clean = provider
                .api_host
                .trim()
                .trim_end_matches('/')
                .trim_end_matches('#');
            let base = if clean.ends_with("/v1beta") {
                clean.to_string()
            } else {
                format!("{clean}/v1beta")
            };
            let url = format!(
                "{base}/models/{chosen_model}:generateContent?key={}",
                provider.api_key.trim()
            );
            client
                .post(&url)
                .json(&json!({
                    "contents": [{ "role": "user", "parts": [{ "text": "hi" }] }]
                }))
                .send()
                .await
                .map_err(|e| format!("Connection failed: {e}"))?
        }
        _ => {
            let url = resolve_openai_url(&provider.api_host, "/chat/completions");
            let mut req = client.post(&url).json(&json!({
                "model": chosen_model,
                "max_tokens": 16,
                "messages": [{ "role": "user", "content": "hi" }]
            }));
            if !provider.api_key.trim().is_empty() {
                req = req.bearer_auth(provider.api_key.trim());
            }
            req.send()
                .await
                .map_err(|e| format!("Connection failed: {e}"))?
        }
    };

    if resp.status().is_success() {
        Ok("OK".to_string())
    } else {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        Err(format!("HTTP {status}: {text}"))
    }
}
