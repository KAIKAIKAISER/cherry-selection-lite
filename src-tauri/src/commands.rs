use crate::config::{save_config_to_disk, AppConfig, ModelConfig, ProviderConfig};
use crate::llm::{self, ChatMessage, LlmManager};
use crate::selection::{
    clamp_action_position, hide_toolbar_window, show_toolbar_with_payload,
    trigger_manual_capture, ActionTriggerPayload, ToolbarShowPayload,
};
use crate::tray::update_tray_labels;
use crate::windows_mgr::{ensure_action_window, open_or_focus_main_window, trim_process_memory};
use arboard::Clipboard;
use parking_lot::{Mutex, RwLock};
use serde::Deserialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub struct AppState {
    pub config: Arc<RwLock<AppConfig>>,
    pub llm: Arc<LlmManager>,
    pub pending_toolbar: Mutex<Option<ToolbarShowPayload>>,
    pub pending_action: Mutex<Option<ActionTriggerPayload>>,
}

pub fn sync_global_shortcut(app: &AppHandle, config: &AppConfig) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if config.selection.enabled && config.selection.trigger_mode == "shortcut" {
        let shortcut = config.selection.shortcut.trim();
        if let Ok(sc) = shortcut.parse::<Shortcut>() {
            let _ = gs.register(sc);
        }
    }
}

pub fn sync_autostart(app: &AppHandle, enabled: bool) {
    let manager = app.autolaunch();
    if enabled {
        let _ = manager.enable();
    } else {
        let _ = manager.disable();
    }
}

#[tauri::command]
pub fn get_config(state: State<'_, AppState>) -> AppConfig {
    state.config.read().clone()
}

#[tauri::command]
pub fn save_config(
    app: AppHandle,
    state: State<'_, AppState>,
    config: AppConfig,
) -> Result<AppConfig, String> {
    save_config_to_disk(&app, &config)?;
    {
        let mut guard = state.config.write();
        *guard = config.clone();
    }
    sync_global_shortcut(&app, &config);
    sync_autostart(&app, config.general.autostart);
    update_tray_labels(&app, &config);
    let _ = app.emit("config:updated", config.clone());
    Ok(config)
}

#[tauri::command]
pub fn hide_toolbar(app: AppHandle) {
    hide_toolbar_window(&app);
}

#[tauri::command]
pub fn resize_toolbar(app: AppHandle, width: f64, height: f64) {
    if let Some(win) = app.get_webview_window("toolbar") {
        let w = width.clamp(120.0, 960.0);
        let h = height.clamp(36.0, 64.0);
        let _ = win.set_size(LogicalSize::new(w, h));
    }
}

#[tauri::command]
pub fn trigger_selection_capture(app: AppHandle, state: State<'_, AppState>) {
    trigger_manual_capture(app, state.config.clone());
}

#[tauri::command]
pub async fn open_test_toolbar(app: AppHandle, text: Option<String>) {
    let sample = text.unwrap_or_else(|| {
        "Cherry Selection Lite is a lightweight AI selection assistant powered by Rust and Tauri."
            .to_string()
    });
    let (x, y) = if let Some(win) = app.get_webview_window("main") {
        if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
            (pos.x + (size.width as i32) / 2, pos.y + 140)
        } else {
            (600, 300)
        }
    } else {
        (600, 300)
    };
    show_toolbar_with_payload(
        &app,
        ToolbarShowPayload {
            text: sample,
            program_name: "cherry-selection-lite.exe".to_string(),
            x,
            y,
        },
        x,
        y,
    );
}

#[tauri::command]
pub fn get_pending_toolbar(state: State<'_, AppState>) -> Option<ToolbarShowPayload> {
    state.pending_toolbar.lock().clone()
}

#[tauri::command]
pub fn get_pending_action(state: State<'_, AppState>) -> Option<ActionTriggerPayload> {
    state.pending_action.lock().clone()
}

#[tauri::command]
pub fn get_detected_system_proxy() -> Option<String> {
    llm::detect_system_proxy_display()
}

#[tauri::command]
pub async fn open_action_window(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: ActionTriggerPayload,
) -> Result<(), String> {
    hide_toolbar_window(&app);

    *state.pending_action.lock() = Some(payload.clone());

    let cfg = state.config.read().clone();
    let w = if cfg.selection.remember_win_size {
        cfg.selection.window_width.clamp(360, 1200)
    } else {
        520
    };
    let h = if cfg.selection.remember_win_size {
        cfg.selection.window_height.clamp(260, 960)
    } else {
        460
    };

    let win = ensure_action_window(&app, w as f64, h as f64, cfg.selection.auto_pin)?;

    let _ = win.set_size(LogicalSize::new(w as f64, h as f64));
    let scale = win.scale_factor().unwrap_or(1.0);
    let phys_w = (w as f64 * scale) as i32;
    let phys_h = (h as f64 * scale) as i32;
    let (px, py) = clamp_action_position(&app, cfg.selection.follow_toolbar, phys_w, phys_h);

    let _ = win.set_position(PhysicalPosition::new(px, py));
    let _ = win.set_always_on_top(cfg.selection.auto_pin);
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit_to("action", "selection:action-trigger", payload);
    Ok(())
}

#[tauri::command]
pub fn pin_action_window(app: AppHandle, pinned: bool) {
    if let Some(win) = app.get_webview_window("action") {
        let _ = win.set_always_on_top(pinned);
    }
}

#[tauri::command]
pub async fn close_action_window(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    *state.pending_action.lock() = None;
    if let Some(win) = app.get_webview_window("action") {
        let _ = win.destroy();
    }
    trim_process_memory();
    Ok(())
}

#[tauri::command]
pub fn minimize_action_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("action") {
        let _ = win.minimize();
    }
}

#[tauri::command]
pub fn save_action_window_size(
    app: AppHandle,
    state: State<'_, AppState>,
    width: u32,
    height: u32,
) {
    let updated = {
        let mut cfg = state.config.write();
        if !cfg.selection.remember_win_size {
            return;
        }
        cfg.selection.window_width = width.clamp(360, 1200);
        cfg.selection.window_height = height.clamp(260, 960);
        cfg.clone()
    };
    let _ = save_config_to_disk(&app, &updated);
}

#[tauri::command]
pub fn copy_to_clipboard(text: String) -> Result<(), String> {
    let mut cb = Clipboard::new().map_err(|e| format!("Clipboard error: {e}"))?;
    cb.set_text(text)
        .map_err(|e| format!("Clipboard write error: {e}"))
}

#[tauri::command]
pub async fn show_settings_window(app: AppHandle) {
    open_or_focus_main_window(&app);
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamRequest {
    pub session_id: String,
    pub provider_id: String,
    pub model_id: String,
    pub system_prompt: Option<String>,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub enable_web_search: bool,
}

#[tauri::command]
pub async fn start_llm_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request: StreamRequest,
) -> Result<(), String> {
    let cfg = state.config.read().clone();
    let provider = cfg
        .providers
        .into_iter()
        .find(|p| p.id == request.provider_id)
        .ok_or_else(|| format!("Provider '{}' not found", request.provider_id))?;

    let session_id = request.session_id.clone();
    let llm_mgr = state.llm.clone();
    let app_clone = app.clone();
    let proxy_url = cfg.general.proxy_url;

    let handle = tokio::spawn(async move {
        llm::stream_chat(
            app_clone,
            session_id.clone(),
            provider,
            request.model_id,
            request.system_prompt,
            request.messages,
            proxy_url,
            request.enable_web_search,
        )
        .await;
        llm_mgr.remove(&session_id);
    });

    state
        .llm
        .insert(request.session_id, handle.abort_handle());
    Ok(())
}

#[tauri::command]
pub fn stop_llm_stream(state: State<'_, AppState>, session_id: String) {
    state.llm.cancel(&session_id);
}

#[tauri::command]
pub async fn fetch_provider_models(
    state: State<'_, AppState>,
    provider: ProviderConfig,
) -> Result<Vec<ModelConfig>, String> {
    let proxy_url = state.config.read().general.proxy_url.clone();
    llm::fetch_models(provider, proxy_url).await
}

#[tauri::command]
pub async fn test_provider_connection(
    state: State<'_, AppState>,
    provider: ProviderConfig,
    model_id: String,
) -> Result<String, String> {
    let proxy_url = state.config.read().general.proxy_url.clone();
    llm::test_connection(provider, model_id, proxy_url).await
}
