#[cfg(windows)]
mod win_hook;

use crate::config::AppConfig;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolbarShowPayload {
    pub text: String,
    pub program_name: String,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionTriggerPayload {
    pub session_id: String,
    pub action_id: String,
    pub action_name: String,
    pub is_built_in: bool,
    pub icon: Option<String>,
    pub prompt: Option<String>,
    pub selected_text: String,
    pub program_name: String,
    pub model_provider_id: Option<String>,
    pub model_id: Option<String>,
    #[serde(default)]
    pub image_base64: Option<String>,
    #[serde(default)]
    pub image_mime: Option<String>,
}

pub fn init_selection_monitor(app: AppHandle, config: Arc<RwLock<AppConfig>>) {
    #[cfg(windows)]
    win_hook::start_hook_thread(app, config);

    #[cfg(not(windows))]
    {
        let _ = (app, config);
    }
}

pub fn trigger_manual_capture(app: AppHandle, config: Arc<RwLock<AppConfig>>) {
    #[cfg(windows)]
    win_hook::trigger_capture_at_cursor(app, config);

    #[cfg(not(windows))]
    {
        let _ = (app, config);
    }
}

pub fn hide_toolbar_window(app: &AppHandle) {
    #[cfg(windows)]
    win_hook::hide_toolbar(app);

    #[cfg(not(windows))]
    {
        if let Some(win) = tauri::Manager::get_webview_window(app, "toolbar") {
            let _ = win.hide();
        }
    }
}

pub fn show_toolbar_with_payload(app: &AppHandle, payload: ToolbarShowPayload, x: i32, y: i32) {
    #[cfg(windows)]
    win_hook::show_toolbar_at(app, payload, x, y);

    #[cfg(not(windows))]
    {
        let _ = (app, payload, x, y);
    }
}

pub fn clamp_action_position(app: &AppHandle, follow_toolbar: bool, width: i32, height: i32) -> (i32, i32) {
    #[cfg(windows)]
    {
        win_hook::compute_action_window_pos(app, follow_toolbar, width, height)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, follow_toolbar, width, height);
        (200, 200)
    }
}

pub fn get_last_toolbar_pos() -> Option<(i32, i32)> {
    #[cfg(windows)]
    {
        win_hook::get_last_toolbar_pos()
    }
    #[cfg(not(windows))]
    {
        None
    }
}
