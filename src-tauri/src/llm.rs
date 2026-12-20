use crate::config::{ModelConfig, ProviderConfig};
use futures_util::StreamExt;
use parking_lot::Mutex;
use reqwest::{Client, Proxy};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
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
    #[serde(default)]
    pub image_base64: Option<String>,
    #[serde(default)]
    pub image_mime: Option<String>,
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

#[cfg(windows)]
fn read_windows_system_proxy() -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        REG_DWORD, REG_SZ, REG_VALUE_TYPE,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe {
        let subkey = to_wide("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
        .is_err()
        {
            return None;
        }

        let enable_name = to_wide("ProxyEnable");
        let mut val_type = REG_VALUE_TYPE::default();
        let mut enable_buf = [0u8; 4];
        let mut enable_len = 4u32;
        let enabled = RegQueryValueExW(
            hkey,
            PCWSTR(enable_name.as_ptr()),
            None,
            Some(&mut val_type),
            Some(enable_buf.as_mut_ptr()),
            Some(&mut enable_len),
        )
        .is_ok()
            && val_type == REG_DWORD
            && enable_len == 4
            && u32::from_le_bytes(enable_buf) == 1;

        if !enabled {
            let _ = RegCloseKey(hkey);
            return None;
        }

        let server_name = to_wide("ProxyServer");
        let mut srv_type = REG_VALUE_TYPE::default();
        let mut srv_buf = vec![0u8; 1024];
        let mut srv_len = srv_buf.len() as u32;
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(server_name.as_ptr()),
            None,
            Some(&mut srv_type),
            Some(srv_buf.as_mut_ptr()),
            Some(&mut srv_len),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);

        if !ok || srv_type != REG_SZ || srv_len < 2 {
            return None;
        }

        let u16_len = (srv_len as usize) / 2;
        let slice = std::slice::from_raw_parts(srv_buf.as_ptr() as *const u16, u16_len);
        let raw = String::from_utf16_lossy(slice)
            .trim_matches('\0')
            .trim()
            .to_string();
        if raw.is_empty() {
            return None;
        }

        Some(normalize_windows_proxy_string(&raw))
    }
}

#[cfg(not(windows))]
fn read_windows_system_proxy() -> Option<String> {
    None
}

fn normalize_windows_proxy_string(raw: &str) -> String {
    if raw.contains('=') {
        let mut https_val = None;
        let mut http_val = None;
        let mut socks_val = None;
        for part in raw.split(';') {
            let part = part.trim();
            if let Some((scheme, addr)) = part.split_once('=') {
                let addr = addr.trim();
                if addr.is_empty() {
                    continue;
                }
                match scheme.trim().to_ascii_lowercase().as_str() {
                    "https" => https_val = Some(addr.to_string()),
                    "http" => http_val = Some(addr.to_string()),
                    "socks" | "socks5" => socks_val = Some(addr.to_string()),
                    _ => {}
                }
            }
        }
        if let Some(addr) = https_val.or(http_val) {
            return if addr.contains("://") {
                addr
            } else {
                format!("http://{addr}")
            };
        }
        if let Some(addr) = socks_val {
            return if addr.contains("://") {
                addr
            } else {
                format!("socks5://{addr}")
            };
        }
    }

    if raw.contains("://") {
        raw.to_string()
    } else {
        format!("http://{raw}")
    }
}

pub fn detect_system_proxy_display() -> Option<String> {
    read_windows_system_proxy().or_else(|| {
        std::env::var("HTTPS_PROXY")
            .or_else(|_| std::env::var("https_proxy"))
            .or_else(|_| std::env::var("HTTP_PROXY"))
            .or_else(|_| std::env::var("http_proxy"))
            .ok()
            .filter(|s| !s.trim().is_empty())
    })
}

static HTTP_CLIENT_CACHE: Mutex<Option<(String, Client)>> = Mutex::new(None);

pub fn build_http_client(proxy_url: &str) -> Result<Client, String> {
    let trimmed = proxy_url.trim();
    let (cache_key, mode) = if trimmed.eq_ignore_ascii_case("direct") {
        ("direct".to_string(), 0u8)
    } else if !trimmed.is_empty() {
        (format!("custom:{trimmed}"), 1u8)
    } else if let Some(sys_proxy) = read_windows_system_proxy() {
        (format!("sys:{sys_proxy}"), 2u8)
    } else {
        ("none".to_string(), 3u8)
    };

    {
        let cache = HTTP_CLIENT_CACHE.lock();
        if let Some((ref key, ref client)) = *cache {
            if key == &cache_key {
                return Ok(client.clone());
            }
        }
    }

    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(180));

    match mode {
        0 => {
            builder = builder.no_proxy();
        }
        1 => {
            let proxy = Proxy::all(trimmed).map_err(|e| format!("Invalid proxy URL: {e}"))?;
            builder = builder.proxy(proxy);
        }
        2 => {
            if let Some(sys_proxy) = cache_key.strip_prefix("sys:") {
                if let Ok(proxy) = Proxy::all(sys_proxy) {
                    builder = builder.proxy(proxy);
                }
            }
        }
        _ => {}
    }

    let client = builder
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    *HTTP_CLIENT_CACHE.lock() = Some((cache_key, client.clone()));
    Ok(client)
}

fn is_local_host(api_host: &str) -> bool {
    let lower = api_host.to_ascii_lowercase();
    lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("[::1]")
}

fn ensure_api_key_if_needed(provider: &ProviderConfig) -> Result<(), String> {
    if provider.api_key.trim().is_empty()
        && provider.id != "ollama"
        && !is_local_host(&provider.api_host)
    {
        return Err("API Key is empty. Please enter your API Key first.".to_string());
    }
    Ok(())
}

fn resolve_openai_url(api_host: &str, suffix: &str) -> String {
    let host = api_host.trim();
    if host.ends_with('#') {
        let exact = host.trim_end_matches('#').trim_end_matches('/');
        if suffix == "/models" && exact.ends_with("/chat/completions") {
            return format!(
                "{}/models",
                exact.trim_end_matches("/chat/completions")
            );
        }
        return exact.to_string();
    }
    let clean = host.trim_end_matches('/');
    if clean.ends_with("/v1") || clean.ends_with("/v4") || clean.contains("/v1/") {
        format!("{clean}{suffix}")
    } else {
        format!("{clean}/v1{suffix}")
    }
}

fn resolve_anthropic_url(api_host: &str, suffix: &str) -> String {
    let host = api_host.trim();
    if host.ends_with('#') {
        let exact = host.trim_end_matches('#').trim_end_matches('/');
        if suffix == "/models" && exact.ends_with("/messages") {
            return format!("{}/models", exact.trim_end_matches("/messages"));
        }
        return exact.to_string();
    }
    let clean = host.trim_end_matches('/');
    if clean.ends_with("/v1") {
        format!("{clean}{suffix}")
    } else {
        format!("{clean}/v1{suffix}")
    }
}

fn resolve_gemini_base(api_host: &str) -> String {
    let clean = api_host.trim().trim_end_matches('/').trim_end_matches('#');
    if clean.ends_with("/v1beta") || clean.ends_with("/v1") {
        clean.to_string()
    } else {
        format!("{clean}/v1beta")
    }
}

fn resolve_gemini_stream_url(api_host: &str, model_id: &str, api_key: &str) -> String {
    let base = resolve_gemini_base(api_host);
    format!(
        "{base}/models/{model_id}:streamGenerateContent?alt=sse&key={}",
        percent_encode(api_key)
    )
}

fn resolve_gemini_models_url(api_host: &str, api_key: &str, page_token: Option<&str>) -> String {
    let base = resolve_gemini_base(api_host);
    let enc_key = percent_encode(api_key);
    match page_token {
        Some(tok) if !tok.is_empty() => {
            format!(
                "{base}/models?pageSize=1000&pageToken={}&key={enc_key}",
                percent_encode(tok)
            )
        }
        _ => format!("{base}/models?pageSize=1000&key={enc_key}"),
    }
}

fn format_http_error(status: reqwest::StatusCode, text: &str, provider_type: &str) -> String {
    let base = format!("HTTP {status}: {text}");
    if provider_type == "gemini" && status.as_u16() == 403 {
        return format!(
            "{base}\n(Hint: Check that your Gemini API Key is valid, Generative Language API is enabled, and proxy is reachable if required in your region.)"
        );
    }
    base
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn unescape_xml(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

fn extract_xml_tag<'a>(block: &'a str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = block.find(&open)? + open.len();
    let end = block[start..].find(&close)? + start;
    let raw = block[start..end]
        .trim()
        .trim_start_matches("<![CDATA[")
        .trim_end_matches("]]>");
    Some(unescape_xml(raw))
}

async fn fetch_web_search_context(client: &Client, query: &str) -> Option<String> {
    let clean_query: String = query
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(160)
        .collect();
    if clean_query.trim().is_empty() {
        return None;
    }
    let url = format!(
        "https://www.bing.com/search?format=rss&q={}",
        percent_encode(&clean_query)
    );
    let resp = tokio::time::timeout(
        Duration::from_secs(8),
        client
            .get(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let xml = resp.text().await.ok()?;
    let mut results = Vec::new();
    let mut rest = xml.as_str();
    while let Some(start) = rest.find("<item>") {
        let after_start = &rest[start + 6..];
        let Some(end) = after_start.find("</item>") else {
            break;
        };
        let item_block = &after_start[..end];
        let title = extract_xml_tag(item_block, "title").unwrap_or_default();
        let link = extract_xml_tag(item_block, "link").unwrap_or_default();
        let desc = extract_xml_tag(item_block, "description").unwrap_or_default();
        if !title.is_empty() && !link.is_empty() {
            results.push(format!(
                "{}. **{}**\n   URL: {}\n   Snippet: {}",
                results.len() + 1,
                title,
                link,
                desc
            ));
        }
        if results.len() >= 5 {
            break;
        }
        rest = &after_start[end + 7..];
    }
    if results.is_empty() {
        None
    } else {
        Some(results.join("\n\n"))
    }
}

fn extract_gemini_grounding_sources(val: &Value, sources: &mut Vec<(String, String)>) {
    if let Some(chunks) = val
        .pointer("/candidates/0/groundingMetadata/groundingChunks")
        .and_then(|v| v.as_array())
    {
        for c in chunks {
            if let Some(web) = c.get("web") {
                let uri = web.get("uri").and_then(|v| v.as_str()).unwrap_or("").trim();
                let title = web.get("title").and_then(|v| v.as_str()).unwrap_or(uri).trim();
                if !uri.is_empty() && !sources.iter().any(|(_, u)| u == uri) {
                    sources.push((title.to_string(), uri.to_string()));
                }
            }
        }
    }
}

pub async fn stream_chat(
    app: AppHandle,
    session_id: String,
    provider: ProviderConfig,
    model_id: String,
    system_prompt: Option<String>,
    messages: Vec<ChatMessage>,
    proxy_url: String,
    enable_web_search: bool,
) {
    let res = run_stream(
        &app,
        &session_id,
        &provider,
        &model_id,
        system_prompt.as_deref(),
        &messages,
        &proxy_url,
        enable_web_search,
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
    enable_web_search: bool,
) -> Result<(), String> {
    ensure_api_key_if_needed(provider)?;
    let client = build_http_client(proxy_url)?;
    let ptype = provider.provider_type.as_str();
    let api_key = provider.api_key.trim();

    let is_openrouter = provider.api_host.to_ascii_lowercase().contains("openrouter.ai");
    let is_openai_search_preview = model_id.to_ascii_lowercase().contains("search-preview");
    let last_user_has_image = messages
        .iter()
        .rev()
        .find(|m| m.role == "user")
        .and_then(|m| m.image_base64.as_ref())
        .is_some();
    let needs_bing_grounding = enable_web_search
        && !last_user_has_image
        && ptype != "anthropic"
        && ptype != "gemini"
        && !is_openrouter
        && !is_openai_search_preview;

    let mut effective_system = system_prompt.unwrap_or("").to_string();
    if needs_bing_grounding {
        if let Some(last_user) = messages.iter().rev().find(|m| m.role == "user") {
            if let Some(web_ctx) = fetch_web_search_context(&client, &last_user.content).await {
                let addendum = format!(
                    "Web search is enabled. Use the following live web search results to supplement and verify your answer, and cite relevant source URLs in Markdown when helpful:\n\n{web_ctx}"
                );
                if effective_system.trim().is_empty() {
                    effective_system = addendum;
                } else {
                    effective_system = format!("{effective_system}\n\n{addendum}");
                }
            }
        }
    }

    let response = match ptype {
        "anthropic" => {
            let url = resolve_anthropic_url(&provider.api_host, "/messages");
            let anthropic_msgs: Vec<Value> = messages
                .iter()
                .map(|m| {
                    if let Some(ref b64) = m.image_base64 {
                        let mime = m.image_mime.as_deref().unwrap_or("image/png");
                        let mut blocks = vec![json!({
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": mime,
                                "data": b64
                            }
                        })];
                        if !m.content.trim().is_empty() {
                            blocks.push(json!({ "type": "text", "text": m.content }));
                        }
                        json!({ "role": m.role, "content": blocks })
                    } else {
                        json!({ "role": m.role, "content": m.content })
                    }
                })
                .collect();
            let mut body = json!({
                "model": model_id,
                "max_tokens": 4096,
                "stream": true,
                "messages": anthropic_msgs,
            });
            if !effective_system.trim().is_empty() {
                body["system"] = json!(effective_system);
            }
            if enable_web_search {
                body["tools"] = json!([{
                    "type": "web_search_20250305",
                    "name": "web_search",
                    "max_uses": 5
                }]);
            }
            client
                .post(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .header("content-type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
        "gemini" => {
            let url = resolve_gemini_stream_url(&provider.api_host, model_id, api_key);
            let contents: Vec<Value> = messages
                .iter()
                .map(|m| {
                    let role = if m.role == "assistant" { "model" } else { "user" };
                    let mut parts = Vec::new();
                    if let Some(ref b64) = m.image_base64 {
                        let mime = m.image_mime.as_deref().unwrap_or("image/png");
                        parts.push(json!({
                            "inline_data": {
                                "mime_type": mime,
                                "data": b64
                            }
                        }));
                    }
                    if !m.content.trim().is_empty() || parts.is_empty() {
                        parts.push(json!({ "text": m.content }));
                    }
                    json!({
                        "role": role,
                        "parts": parts
                    })
                })
                .collect();
            let mut body = json!({ "contents": contents });
            if !effective_system.trim().is_empty() {
                body["systemInstruction"] = json!({
                    "parts": [{ "text": effective_system }]
                });
            }
            if enable_web_search {
                body["tools"] = json!([{ "google_search": {} }]);
            }
            client
                .post(&url)
                .header("x-goog-api-key", api_key)
                .header("content-type", "application/json")
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
        _ => {
            let url = resolve_openai_url(&provider.api_host, "/chat/completions");
            let mut full_msgs = Vec::new();
            if !effective_system.trim().is_empty() {
                full_msgs.push(json!({ "role": "system", "content": effective_system }));
            }
            for m in messages {
                if let Some(ref b64) = m.image_base64 {
                    let mime = m.image_mime.as_deref().unwrap_or("image/png");
                    let mut parts = Vec::new();
                    if !m.content.trim().is_empty() {
                        parts.push(json!({ "type": "text", "text": m.content }));
                    }
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{mime};base64,{b64}")
                        }
                    }));
                    full_msgs.push(json!({ "role": m.role, "content": parts }));
                } else {
                    full_msgs.push(json!({ "role": m.role, "content": m.content }));
                }
            }
            let mut body = json!({
                "model": model_id,
                "messages": full_msgs,
                "stream": true,
            });
            if enable_web_search {
                if is_openrouter {
                    body["plugins"] = json!([{ "id": "web" }]);
                } else if is_openai_search_preview {
                    body["web_search_options"] = json!({});
                }
            }
            let mut req = client
                .post(&url)
                .header("content-type", "application/json")
                .json(&body);
            if !api_key.is_empty() {
                req = req.bearer_auth(api_key);
            }
            req.send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format_http_error(status, &text, ptype));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut gemini_sources: Vec<(String, String)> = Vec::new();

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
                if !gemini_sources.is_empty() {
                    let footer = gemini_sources
                        .iter()
                        .map(|(t, u)| format!("- [{t}]({u})"))
                        .collect::<Vec<_>>()
                        .join("\n");
                    let _ = app.emit_to(
                        "action",
                        "llm:chunk",
                        LlmChunkEvent {
                            session_id: session_id.to_string(),
                            delta: format!("\n\n---\n**Sources:**\n{footer}"),
                            reasoning_delta: String::new(),
                        },
                    );
                }
                return Ok(());
            }

            if let Ok(val) = serde_json::from_str::<Value>(data) {
                if ptype == "gemini" {
                    extract_gemini_grounding_sources(&val, &mut gemini_sources);
                }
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

    if !gemini_sources.is_empty() {
        let footer = gemini_sources
            .iter()
            .map(|(t, u)| format!("- [{t}]({u})"))
            .collect::<Vec<_>>()
            .join("\n");
        let _ = app.emit_to(
            "action",
            "llm:chunk",
            LlmChunkEvent {
                session_id: session_id.to_string(),
                delta: format!("\n\n---\n**Sources:**\n{footer}"),
                reasoning_delta: String::new(),
            },
        );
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

fn dedupe_models(models: Vec<ModelConfig>) -> Vec<ModelConfig> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for m in models {
        if !m.id.trim().is_empty() && seen.insert(m.id.clone()) {
            out.push(m);
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn parse_openai_compatible_models(val: &Value) -> Vec<ModelConfig> {
    let mut out = Vec::new();
    let items = val
        .get("data")
        .and_then(|v| v.as_array())
        .or_else(|| val.get("models").and_then(|v| v.as_array()))
        .or_else(|| val.as_array());

    if let Some(arr) = items {
        for item in arr {
            if let Some(id) = item
                .get("id")
                .or_else(|| item.get("name"))
                .or_else(|| item.get("model"))
                .and_then(|v| v.as_str())
            {
                let clean_id = id.strip_prefix("models/").unwrap_or(id).to_string();
                let display = item
                    .get("displayName")
                    .or_else(|| item.get("display_name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or(&clean_id)
                    .to_string();
                out.push(ModelConfig {
                    id: clean_id,
                    name: display,
                    enable_web_search: false,
                });
            } else if let Some(s) = item.as_str() {
                out.push(ModelConfig {
                    id: s.to_string(),
                    name: s.to_string(),
                    enable_web_search: false,
                });
            }
        }
    }
    out
}

pub async fn fetch_models(
    provider: ProviderConfig,
    proxy_url: String,
) -> Result<Vec<ModelConfig>, String> {
    ensure_api_key_if_needed(&provider)?;
    let client = build_http_client(&proxy_url)?;
    let api_key = provider.api_key.trim();

    match provider.provider_type.as_str() {
        "anthropic" => {
            let url = resolve_anthropic_url(&provider.api_host, "/models");
            let resp = client
                .get(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .map_err(|e| format!("Failed to fetch Anthropic models: {e}"))?;

            if resp.status().is_success() {
                let val: Value = resp
                    .json()
                    .await
                    .map_err(|e| format!("Invalid JSON response: {e}"))?;
                let parsed = parse_openai_compatible_models(&val);
                if !parsed.is_empty() {
                    return Ok(dedupe_models(parsed));
                }
            } else if resp.status().as_u16() == 401 || resp.status().as_u16() == 403 {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                return Err(format_http_error(status, &text, "anthropic"));
            }

            Ok(vec![
                ModelConfig {
                    id: "claude-sonnet-4-20250514".to_string(),
                    name: "Claude Sonnet 4".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "claude-3-7-sonnet-20250219".to_string(),
                    name: "Claude 3.7 Sonnet".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "claude-3-5-haiku-20241022".to_string(),
                    name: "Claude 3.5 Haiku".to_string(),
                    enable_web_search: false,
                },
            ])
        }
        "gemini" => {
            let mut out = Vec::new();
            let mut page_token: Option<String> = None;

            for _ in 0..5 {
                let url = resolve_gemini_models_url(
                    &provider.api_host,
                    api_key,
                    page_token.as_deref(),
                );
                let resp = client
                    .get(&url)
                    .header("x-goog-api-key", api_key)
                    .send()
                    .await
                    .map_err(|e| format!("Failed to fetch Gemini models: {e}"))?;
                if !resp.status().is_success() {
                    let status = resp.status();
                    let text = resp.text().await.unwrap_or_default();
                    return Err(format_http_error(status, &text, "gemini"));
                }
                let val: Value = resp
                    .json()
                    .await
                    .map_err(|e| format!("Invalid JSON response: {e}"))?;

                if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(methods) = item
                            .get("supportedGenerationMethods")
                            .and_then(|v| v.as_array())
                        {
                            let supports_chat = methods.iter().any(|m| {
                                matches!(
                                    m.as_str(),
                                    Some("generateContent") | Some("streamGenerateContent")
                                )
                            });
                            if !supports_chat {
                                continue;
                            }
                        }
                        if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                            let id = name.strip_prefix("models/").unwrap_or(name).to_string();
                            let display = item
                                .get("displayName")
                                .and_then(|v| v.as_str())
                                .unwrap_or(&id)
                                .to_string();
                            out.push(ModelConfig {
                                id,
                                name: display,
                                enable_web_search: false,
                            });
                        }
                    }
                } else {
                    out.extend(parse_openai_compatible_models(&val));
                }

                page_token = val
                    .get("nextPageToken")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                if page_token.is_none() {
                    break;
                }
            }

            Ok(dedupe_models(out))
        }
        _ => {
            let url = resolve_openai_url(&provider.api_host, "/models");
            let mut req = client.get(&url);
            if !api_key.is_empty() {
                req = req.bearer_auth(api_key);
            }
            let resp = req.send().await;

            match resp {
                Ok(r) if r.status().is_success() => {
                    let val: Value = r
                        .json()
                        .await
                        .map_err(|e| format!("Invalid JSON response: {e}"))?;
                    let parsed = dedupe_models(parse_openai_compatible_models(&val));
                    if !parsed.is_empty() || !provider.api_host.contains("11434") {
                        return Ok(parsed);
                    }
                }
                Ok(r) => {
                    if !(provider.api_host.contains("11434") || provider.id == "ollama") {
                        let status = r.status();
                        let text = r.text().await.unwrap_or_default();
                        return Err(format_http_error(status, &text, "openai"));
                    }
                }
                Err(e) => {
                    if !(provider.api_host.contains("11434") || provider.id == "ollama") {
                        return Err(format!("Failed to fetch models: {e}"));
                    }
                }
            }

            // Fallback to Ollama native /api/tags
            let ollama_url = format!(
                "{}/api/tags",
                provider.api_host.trim().trim_end_matches('/').trim_end_matches('#')
            );
            let resp = client
                .get(&ollama_url)
                .send()
                .await
                .map_err(|e| format!("Failed to fetch Ollama models: {e}"))?;
            if !resp.status().is_success() {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                return Err(format_http_error(status, &text, "openai"));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("Invalid JSON response: {e}"))?;
            Ok(dedupe_models(parse_openai_compatible_models(&val)))
        }
    }
}

pub async fn test_connection(
    provider: ProviderConfig,
    model_id: String,
    proxy_url: String,
) -> Result<String, String> {
    ensure_api_key_if_needed(&provider)?;
    let client = build_http_client(&proxy_url)?;
    let api_key = provider.api_key.trim();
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
            let url = resolve_anthropic_url(&provider.api_host, "/messages");
            client
                .post(&url)
                .header("x-api-key", api_key)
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
            let base = resolve_gemini_base(&provider.api_host);
            let url = format!(
                "{base}/models/{chosen_model}:generateContent?key={}",
                percent_encode(api_key)
            );
            client
                .post(&url)
                .header("x-goog-api-key", api_key)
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
            if !api_key.is_empty() {
                req = req.bearer_auth(api_key);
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
        Err(format_http_error(status, &text, &provider.provider_type))
    }
}
