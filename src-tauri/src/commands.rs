use crate::config::{save_config_to_disk, AppConfig, ModelConfig, ProviderConfig};
use crate::llm::{self, ChatMessage, LlmManager};
use crate::longshot::{
    self, stitch_frame, LongshotProgressEvent, LongshotRegion, LongshotSession, StitchOutcome,
};
use crate::screenshot::{
    self, crop_rgba_region, crop_to_png_base64, crop_to_png_bytes, decode_png_base64_to_rgba,
    encode_rgba_for_vision, encode_rgba_png, normalize_png_base64_for_vision, png_bytes_to_jpeg,
    CapturedMonitor, ScreenshotPreviewPayload,
};
use crate::selection::{
    clamp_action_position, hide_toolbar_window, show_toolbar_with_payload,
    trigger_manual_capture, ActionTriggerPayload, ToolbarShowPayload,
};
use crate::tray::update_tray_labels;
use crate::windows_mgr::{
    close_longshot_border, ensure_action_window, open_longshot_window, open_or_focus_main_window,
    prepare_screenshot_overlay, reveal_screenshot_overlay, trim_process_memory,
};
use arboard::{Clipboard, ImageData};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use parking_lot::{Mutex, RwLock};
use serde::Deserialize;
use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State, WebviewWindow};

static SCREENSHOT_CAPTURE_SEQ: AtomicU64 = AtomicU64::new(0);
static SCREENSHOT_ACTIVE: AtomicBool = AtomicBool::new(false);
static SCREENSHOT_IDLE_GEN: AtomicU64 = AtomicU64::new(0);
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub struct AppState {
    pub config: Arc<RwLock<AppConfig>>,
    pub llm: Arc<LlmManager>,
    pub pending_toolbar: Mutex<Option<ToolbarShowPayload>>,
    pub pending_action: Mutex<Option<ActionTriggerPayload>>,
    pub pending_screenshot: Mutex<Option<CapturedMonitor>>,
    pub screenshot_shortcut_error: Mutex<Option<String>>,
    pub longshot: Arc<Mutex<Option<LongshotSession>>>,
}

pub fn sync_global_shortcut(app: &AppHandle, config: &AppConfig) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let mut shortcut_err: Option<String> = None;

    let mut sel_sc: Option<Shortcut> = None;
    if config.selection.enabled && config.selection.trigger_mode == "shortcut" {
        if let Ok(sc) = config.selection.shortcut.trim().parse::<Shortcut>() {
            let _ = gs.register(sc);
            sel_sc = Some(sc);
        }
    }

    if config.selection.screenshot_enabled {
        let raw = config.selection.screenshot_shortcut.trim();
        let effective = if raw.is_empty() { "Ctrl+Alt+A" } else { raw };
        match effective.parse::<Shortcut>() {
            Ok(sc) => {
                if sel_sc.map(|s| s != sc).unwrap_or(true) {
                    if gs.register(sc).is_err() {
                        shortcut_err = Some(format!("CONFLICT::{effective}"));
                    }
                }
            }
            Err(_) => {
                shortcut_err = Some(format!("INVALID::{effective}"));
            }
        }
    }

    if let Some(state) = app.try_state::<AppState>() {
        *state.screenshot_shortcut_error.lock() = shortcut_err.clone();
    }
    let _ = app.emit_to("main", "screenshot:shortcut-status", shortcut_err);
}

pub fn sync_autostart(app: &AppHandle, enabled: bool) -> Result<(), String> {
    crate::autostart::set_enabled(app, enabled, true)
}

#[tauri::command]
pub fn get_config(app: AppHandle, state: State<'_, AppState>) -> AppConfig {
    let mut cfg = state.config.read().clone();
    let effective = crate::autostart::is_effectively_enabled(&app);
    if cfg.general.autostart != effective {
        cfg.general.autostart = effective;
        state.config.write().general.autostart = effective;
    }
    cfg
}

#[tauri::command]
pub fn save_config(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    mut config: AppConfig,
) -> Result<AppConfig, String> {
    let trimmed_ss = config.selection.screenshot_shortcut.trim().to_string();
    config.selection.screenshot_shortcut = if trimmed_ss.is_empty() {
        "Ctrl+Alt+A".to_string()
    } else {
        trimmed_ss
    };
    let trimmed_sel = config.selection.shortcut.trim().to_string();
    config.selection.shortcut = if trimmed_sel.is_empty() {
        "Alt+S".to_string()
    } else {
        trimmed_sel
    };

    let prev = state.config.read().clone();

    let need_autostart_sync = prev.general.autostart != config.general.autostart
        || (config.general.autostart && !crate::autostart::is_effectively_enabled(&app));
    if need_autostart_sync {
        if let Err(err) = sync_autostart(&app, config.general.autostart) {
            let actual = crate::autostart::is_effectively_enabled(&app);
            config.general.autostart = actual;
            state.config.write().general.autostart = actual;
            let _ = app.emit_to(window.label(), "config:updated", state.config.read().clone());
            return Err(err);
        }
    }

    save_config_to_disk(&app, &config)?;
    *state.config.write() = config.clone();

    let shortcut_changed = prev.selection.enabled != config.selection.enabled
        || prev.selection.trigger_mode != config.selection.trigger_mode
        || prev.selection.shortcut != config.selection.shortcut
        || prev.selection.screenshot_enabled != config.selection.screenshot_enabled
        || prev.selection.screenshot_shortcut != config.selection.screenshot_shortcut;
    if shortcut_changed {
        sync_global_shortcut(&app, &config);
    }

    if prev.selection.enabled != config.selection.enabled
        || prev.general.language != config.general.language
    {
        update_tray_labels(&app, &config);
    }

    let sender_label = window.label().to_string();
    for (label, _) in app.webview_windows() {
        if label != sender_label {
            let _ = app.emit_to(&label, "config:updated", config.clone());
        }
    }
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

pub fn open_action_window_internal(
    app: &AppHandle,
    state: &AppState,
    payload: ActionTriggerPayload,
    follow_toolbar: bool,
) -> Result<(), String> {
    hide_toolbar_window(app);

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

    let win = ensure_action_window(app, w as f64, h as f64, cfg.selection.auto_pin)?;

    let _ = win.set_size(LogicalSize::new(w as f64, h as f64));
    let scale = win.scale_factor().unwrap_or(1.0);
    let phys_w = (w as f64 * scale) as i32;
    let phys_h = (h as f64 * scale) as i32;
    let (px, py) = clamp_action_position(
        app,
        follow_toolbar && cfg.selection.follow_toolbar,
        phys_w,
        phys_h,
    );

    let _ = win.set_position(PhysicalPosition::new(px, py));
    let _ = win.set_always_on_top(cfg.selection.auto_pin);
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    let _ = app.emit_to("action", "selection:action-trigger", payload);
    Ok(())
}

#[tauri::command]
pub async fn open_action_window(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: ActionTriggerPayload,
) -> Result<(), String> {
    open_action_window_internal(&app, &state, payload, true)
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

fn hide_and_schedule_screenshot_cleanup(app: &AppHandle, state: &AppState) {
    SCREENSHOT_ACTIVE.store(false, Ordering::SeqCst);
    *state.pending_screenshot.lock() = None;

    if let Some(win) = app.get_webview_window("screenshot") {
        let _ = app.emit_to("screenshot", "screenshot:clear", ());
        let _ = win.hide();
    }

    let gen = SCREENSHOT_IDLE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(90)).await;
        if SCREENSHOT_IDLE_GEN.load(Ordering::SeqCst) == gen
            && !SCREENSHOT_ACTIVE.load(Ordering::SeqCst)
        {
            if let Some(win) = app_clone.get_webview_window("screenshot") {
                let _ = win.destroy();
            }
            trim_process_memory();
        }
    });
}

pub async fn trigger_screenshot_internal(app: AppHandle) -> Result<(), String> {
    if SCREENSHOT_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        if let Some(existing) = app.get_webview_window("screenshot") {
            if existing.is_visible().unwrap_or(false) {
                let _ = existing.set_focus();
            }
        }
        return Ok(());
    }

    // Cancel any pending idle destroy
    SCREENSHOT_IDLE_GEN.fetch_add(1, Ordering::SeqCst);
    hide_toolbar_window(&app);

    let capture_id = SCREENSHOT_CAPTURE_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let captured = match tokio::task::spawn_blocking(move || {
        screenshot::capture_active_monitor(capture_id)
    })
    .await
    {
        Ok(Ok(c)) => c,
        Ok(Err(e)) => {
            SCREENSHOT_ACTIVE.store(false, Ordering::SeqCst);
            return Err(e);
        }
        Err(e) => {
            SCREENSHOT_ACTIVE.store(false, Ordering::SeqCst);
            return Err(format!("Screenshot worker error: {e}"));
        }
    };

    let (mx, my, mw, mh) = (
        captured.monitor_x,
        captured.monitor_y,
        captured.width,
        captured.height,
    );
    let meta = ScreenshotPreviewPayload {
        capture_id: captured.capture_id,
        width: captured.width,
        height: captured.height,
        cursor_x: captured.cursor_x,
        cursor_y: captured.cursor_y,
        windows: captured.windows.clone(),
    };

    if let Some(state) = app.try_state::<AppState>() {
        *state.pending_screenshot.lock() = Some(captured);
    }

    let was_reused = match prepare_screenshot_overlay(&app, mx, my, mw, mh) {
        Ok((_win, reused)) => reused,
        Err(e) => {
            if let Some(state) = app.try_state::<AppState>() {
                *state.pending_screenshot.lock() = None;
            }
            SCREENSHOT_ACTIVE.store(false, Ordering::SeqCst);
            return Err(e);
        }
    };

    if was_reused {
        let _ = app.emit_to("screenshot", "screenshot:ready", meta);
    }

    Ok(())
}

#[tauri::command]
pub async fn start_screenshot_capture(
    app: AppHandle,
    hide_main_first: Option<bool>,
) -> Result<(), String> {
    if hide_main_first.unwrap_or(false) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.minimize();
        }
        tokio::time::sleep(std::time::Duration::from_millis(240)).await;
    }
    trigger_screenshot_internal(app).await
}

#[tauri::command]
pub fn get_screenshot_shortcut_error(state: State<'_, AppState>) -> Option<String> {
    state.screenshot_shortcut_error.lock().clone()
}

#[tauri::command]
pub fn get_screenshot_preview(state: State<'_, AppState>) -> Option<ScreenshotPreviewPayload> {
    let guard = state.pending_screenshot.lock();
    guard.as_ref().map(|cap| ScreenshotPreviewPayload {
        capture_id: cap.capture_id,
        width: cap.width,
        height: cap.height,
        cursor_x: cap.cursor_x,
        cursor_y: cap.cursor_y,
        windows: cap.windows.clone(),
    })
}

#[tauri::command]
pub fn get_screenshot_rgba(state: State<'_, AppState>) -> Result<tauri::ipc::Response, String> {
    let guard = state.pending_screenshot.lock();
    let cap = guard
        .as_ref()
        .ok_or_else(|| "No active screenshot buffer".to_string())?;
    Ok(tauri::ipc::Response::new(cap.rgba.clone()))
}

#[tauri::command]
pub async fn show_screenshot_overlay(
    app: AppHandle,
    state: State<'_, AppState>,
    capture_id: u64,
) -> Result<(), String> {
    let bounds = {
        let guard = state.pending_screenshot.lock();
        match guard.as_ref() {
            Some(cap) if cap.capture_id == capture_id => {
                Some((cap.monitor_x, cap.monitor_y, cap.width, cap.height))
            }
            _ => None,
        }
    };
    if let Some((mx, my, mw, mh)) = bounds {
        reveal_screenshot_overlay(&app, mx, my, mw, mh)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cancel_screenshot(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    hide_and_schedule_screenshot_cleanup(&app, &state);
    Ok(())
}

#[tauri::command]
pub async fn copy_screenshot_region(
    app: AppHandle,
    state: State<'_, AppState>,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    annotated_png_base64: Option<String>,
) -> Result<(), String> {
    let (rgba, cw, ch) = if let Some(b64) = annotated_png_base64.filter(|s| !s.trim().is_empty()) {
        decode_png_base64_to_rgba(&b64)?
    } else {
        let guard = state.pending_screenshot.lock();
        let cap = guard
            .as_ref()
            .ok_or_else(|| "No active screenshot buffer".to_string())?;
        crop_rgba_region(cap, x, y, width, height)?
    };

    let mut cb = Clipboard::new().map_err(|e| format!("Clipboard error: {e}"))?;
    cb.set_image(ImageData {
        width: cw as usize,
        height: ch as usize,
        bytes: Cow::Owned(rgba),
    })
    .map_err(|e| format!("Clipboard image write error: {e}"))?;

    hide_and_schedule_screenshot_cleanup(&app, &state);
    Ok(())
}

#[tauri::command]
pub async fn save_screenshot_file(
    app: AppHandle,
    state: State<'_, AppState>,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    suggested_name: String,
    annotated_png_base64: Option<String>,
) -> Result<Option<String>, String> {
    let png_bytes = if let Some(b64) = annotated_png_base64.filter(|s| !s.trim().is_empty()) {
        BASE64
            .decode(b64.trim())
            .map_err(|e| format!("Invalid annotated PNG base64: {e}"))?
    } else {
        let guard = state.pending_screenshot.lock();
        let cap = guard
            .as_ref()
            .ok_or_else(|| "No active screenshot buffer".to_string())?;
        crop_to_png_bytes(cap, x, y, width, height)?
    };

    // Hide overlay before opening the native Save As dialog so it won't block it
    hide_and_schedule_screenshot_cleanup(&app, &state);

    let default_dir = app
        .path()
        .picture_dir()
        .ok()
        .or_else(|| app.path().desktop_dir().ok());

    let chosen = tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_file_name(&suggested_name)
            .add_filter("PNG Image", &["png"])
            .add_filter("JPEG Image", &["jpg", "jpeg"]);
        if let Some(dir) = default_dir {
            dialog = dialog.set_directory(dir);
        }
        dialog.save_file()
    })
    .await
    .map_err(|e| format!("Save dialog worker error: {e}"))?;

    let Some(path) = chosen else {
        return Ok(None);
    };

    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let bytes_to_write = if ext == "jpg" || ext == "jpeg" {
        png_bytes_to_jpeg(&png_bytes)?
    } else {
        png_bytes
    };

    std::fs::write(&path, &bytes_to_write)
        .map_err(|e| format!("Failed to save screenshot file: {e}"))?;

    Ok(Some(path.to_string_lossy().to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotActionRequest {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub session_id: String,
    pub action_id: String,
    pub action_name: String,
    pub is_built_in: bool,
    pub icon: Option<String>,
    pub prompt: Option<String>,
    pub model_provider_id: Option<String>,
    pub model_id: Option<String>,
    pub annotated_png_base64: Option<String>,
}

#[tauri::command]
pub async fn submit_screenshot_action(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ScreenshotActionRequest,
) -> Result<(), String> {
    let b64 = if let Some(annotated) = request.annotated_png_base64.filter(|s| !s.trim().is_empty())
    {
        normalize_png_base64_for_vision(&annotated)?
    } else {
        let guard = state.pending_screenshot.lock();
        let cap = guard
            .as_ref()
            .ok_or_else(|| "No active screenshot buffer".to_string())?;
        crop_to_png_base64(cap, request.x, request.y, request.width, request.height)?
    };

    hide_and_schedule_screenshot_cleanup(&app, &state);

    let payload = ActionTriggerPayload {
        session_id: request.session_id,
        action_id: request.action_id,
        action_name: request.action_name,
        is_built_in: request.is_built_in,
        icon: request.icon,
        prompt: request.prompt,
        selected_text: String::new(),
        program_name: "screenshot".to_string(),
        model_provider_id: request.model_provider_id,
        model_id: request.model_id,
        image_base64: Some(b64),
        image_mime: Some("image/png".to_string()),
    };

    open_action_window_internal(&app, &state, payload, false)
}

#[tauri::command]
pub async fn start_long_screenshot(
    app: AppHandle,
    state: State<'_, AppState>,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    if width < 24 || height < 24 {
        return Err("Selected region is too small for long screenshot".to_string());
    }

    let (abs_x, abs_y, cw, ch, fallback_frame) = {
        let guard = state.pending_screenshot.lock();
        let cap = guard
            .as_ref()
            .ok_or_else(|| "No active screenshot buffer".to_string())?;
        let (rgba, cw, ch) = crop_rgba_region(cap, x, y, width, height)?;
        (cap.monitor_x + x as i32, cap.monitor_y + y as i32, cw, ch, rgba)
    };

    hide_and_schedule_screenshot_cleanup(&app, &state);

    // Stop any previous longshot session
    close_longshot_border();
    if let Some(prev) = state.longshot.lock().as_mut() {
        prev.active = false;
    }

    // Wait briefly for DWM to finish removing the screenshot overlay, then grab live pixels
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    let initial_frame = tokio::task::spawn_blocking(move || {
        longshot::capture_region_rgba(abs_x, abs_y, cw, ch)
    })
    .await
    .ok()
    .and_then(|r| r.ok())
    .unwrap_or(fallback_frame);

    let region = LongshotRegion {
        abs_x,
        abs_y,
        width: cw,
        height: ch,
    };
    let probes = longshot::scroll_probe_points(&region);
    let region_for_task = region.clone();
    let session = LongshotSession::new(region, initial_frame);
    let initial_event = session.build_progress_event();
    *state.longshot.lock() = Some(session);

    open_longshot_window(&app, abs_x, abs_y, cw, ch)?;
    let _ = app.emit_to("longshot", "longshot:progress", initial_event);

    let longshot_arc = state.longshot.clone();
    let app_clone = app.clone();

    tauri::async_runtime::spawn(async move {
        const SCROLL_ATTEMPTS: [(longshot::WheelMode, usize); 9] = [
            (longshot::WheelMode::ChildPostMessage, 0),
            (longshot::WheelMode::RootPostMessage, 0),
            (longshot::WheelMode::SendInputFallback, 0),
            (longshot::WheelMode::SendInputFallback, 1),
            (longshot::WheelMode::SendInputFallback, 2),
            (longshot::WheelMode::SendInputFallback, 3),
            (longshot::WheelMode::SendInputFallback, 4),
            (longshot::WheelMode::SendInputFallback, 5),
            (longshot::WheelMode::SendInputFallback, 6),
        ];

        let mut was_auto_scrolling = false;
        let mut locked_strategy: Option<(longshot::WheelMode, usize)> = None;
        let mut has_stitched_in_auto = false;
        let mut attempt_idx: usize = 0;
        let mut last_used_strategy: (longshot::WheelMode, usize) =
            (longshot::WheelMode::ChildPostMessage, 0);
        let mut last_stitched_at = std::time::Instant::now();
        let mut last_attempt_rotate = std::time::Instant::now();
        let mut last_scroll_at =
            std::time::Instant::now() - std::time::Duration::from_millis(200);
        let mut last_preview_emit = std::time::Instant::now();
        let mut dirty_preview = false;
        let mut no_overlap_since: Option<std::time::Instant> = None;
        let mut last_cursor = longshot::get_cursor_pos();
        let mut last_cursor_moved_at =
            std::time::Instant::now() - std::time::Duration::from_millis(500);

        loop {
            tokio::time::sleep(std::time::Duration::from_millis(45)).await;

            let curr_cursor = longshot::get_cursor_pos();
            if let (Some(prev_c), Some(cur_c)) = (last_cursor, curr_cursor) {
                if (cur_c.0 - prev_c.0).abs() > 2 || (cur_c.1 - prev_c.1).abs() > 2 {
                    last_cursor_moved_at = std::time::Instant::now();
                }
            }
            last_cursor = curr_cursor;

            let (is_active, is_auto, is_capturing) = {
                let guard = longshot_arc.lock();
                match guard.as_ref() {
                    Some(s) if s.active => (true, s.auto_scrolling, s.capturing),
                    _ => (false, false, false),
                }
            };

            if !is_active {
                break;
            }

            if is_auto {
                if !was_auto_scrolling {
                    was_auto_scrolling = true;
                    locked_strategy = None;
                    has_stitched_in_auto = false;
                    attempt_idx = 0;
                    last_used_strategy = (longshot::WheelMode::ChildPostMessage, 0);
                    last_stitched_at = std::time::Instant::now();
                    last_attempt_rotate = std::time::Instant::now();
                    last_scroll_at =
                        std::time::Instant::now() - std::time::Duration::from_millis(200);
                }

                let bottom_timeout = if has_stitched_in_auto {
                    std::time::Duration::from_millis(1250)
                } else {
                    std::time::Duration::from_millis(2600)
                };

                if last_stitched_at.elapsed() >= bottom_timeout {
                    // Final settle pass to capture any trailing decelerating frames at webpage bottom
                    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                    let mut tail_stitched = false;
                    if let Ok(Ok(tail_frame)) = tokio::task::spawn_blocking(move || {
                        longshot::capture_region_rgba(abs_x, abs_y, cw, ch)
                    })
                    .await
                    {
                        let mut guard = longshot_arc.lock();
                        if let Some(sess) = guard.as_mut().filter(|s| s.active && s.capturing) {
                            let (q_mean, q_max) = longshot::frame_quick_diff(
                                &sess.prev_frame,
                                &tail_frame,
                                cw,
                                ch,
                            );
                            if q_mean >= 0.12 || q_max >= 2.0 {
                                match stitch_frame(sess, tail_frame) {
                                    StitchOutcome::Stitched => {
                                        tail_stitched = true;
                                        dirty_preview = true;
                                        last_stitched_at = std::time::Instant::now();
                                        has_stitched_in_auto = true;
                                        no_overlap_since = None;
                                        sess.reached_bottom = false;
                                        sess.overlap_warning = false;
                                    }
                                    StitchOutcome::MaxHeightReached => {
                                        sess.auto_scrolling = false;
                                        sess.capturing = false;
                                        sess.max_height_reached = true;
                                        sess.overlap_warning = false;
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }

                    if !tail_stitched {
                        let ev = {
                            let mut guard = longshot_arc.lock();
                            if let Some(sess) = guard.as_mut() {
                                sess.auto_scrolling = false;
                                sess.reached_bottom = true;
                                Some(sess.build_progress_event())
                            } else {
                                None
                            }
                        };
                        was_auto_scrolling = false;
                        dirty_preview = false;
                        if let Some(ev) = ev {
                            let _ = app_clone.emit_to("longshot", "longshot:progress", ev);
                            last_preview_emit = std::time::Instant::now();
                        }
                        continue;
                    }
                }

                if locked_strategy.is_none()
                    && last_attempt_rotate.elapsed() >= std::time::Duration::from_millis(260)
                {
                    attempt_idx = (attempt_idx + 1) % SCROLL_ATTEMPTS.len();
                    last_attempt_rotate = std::time::Instant::now();
                }

                if last_scroll_at.elapsed() >= std::time::Duration::from_millis(130) {
                    let cursor_inside = curr_cursor.filter(|&(cx, cy)| {
                        cx >= region_for_task.abs_x + 4
                            && cx <= region_for_task.abs_x + (cw as i32) - 4
                            && cy >= region_for_task.abs_y + 4
                            && cy <= region_for_task.abs_y + (ch as i32) - 4
                    });
                    let cursor_recently_moved =
                        last_cursor_moved_at.elapsed() < std::time::Duration::from_millis(180);

                    let (mode, p_idx, (px, py)) = if let Some((cx, cy)) = cursor_inside {
                        let base_mode = locked_strategy
                            .map(|(m, _)| m)
                            .unwrap_or(longshot::WheelMode::SendInputFallback);
                        let m = if last_stitched_at.elapsed() >= std::time::Duration::from_millis(450)
                        {
                            longshot::WheelMode::SendInputFallback
                        } else {
                            base_mode
                        };
                        (m, 0, (cx, cy))
                    } else if let Some((l_mode, l_idx)) = locked_strategy {
                        if last_stitched_at.elapsed() >= std::time::Duration::from_millis(750) {
                            let next_idx = (l_idx + 1) % probes.len();
                            (
                                longshot::WheelMode::SendInputFallback,
                                next_idx,
                                probes[next_idx],
                            )
                        } else if last_stitched_at.elapsed() >= std::time::Duration::from_millis(450)
                        {
                            (longshot::WheelMode::SendInputFallback, l_idx, probes[l_idx])
                        } else {
                            (l_mode, l_idx, probes[l_idx])
                        }
                    } else {
                        let (m, idx) = SCROLL_ATTEMPTS[attempt_idx];
                        (m, idx, probes[idx])
                    };

                    let should_skip_blip = cursor_inside.is_none()
                        && cursor_recently_moved
                        && mode == longshot::WheelMode::SendInputFallback;

                    if !should_skip_blip {
                        last_used_strategy = (mode, p_idx);
                        let region_copy = region_for_task.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            longshot::send_wheel_step(px, py, -120, mode, &region_copy);
                        })
                        .await;
                        last_scroll_at = std::time::Instant::now();
                    }
                }
            } else {
                was_auto_scrolling = false;
            }

            let mut emit_immediately: Option<LongshotProgressEvent> = None;

            if is_capturing {
                if let Ok(Ok(curr_frame)) = tokio::task::spawn_blocking(move || {
                    longshot::capture_region_rgba(abs_x, abs_y, cw, ch)
                })
                .await
                {
                    let mut guard = longshot_arc.lock();
                    let Some(sess) = guard.as_mut() else {
                        break;
                    };
                    if sess.active && sess.capturing {
                        let (quick_mean, quick_max_row) =
                            longshot::frame_quick_diff(&sess.prev_frame, &curr_frame, cw, ch);
                        if quick_mean >= 0.15 || quick_max_row >= 2.5 {
                            match stitch_frame(sess, curr_frame) {
                                StitchOutcome::Stitched => {
                                    dirty_preview = true;
                                    last_stitched_at = std::time::Instant::now();
                                    if is_auto {
                                        locked_strategy = Some(last_used_strategy);
                                        has_stitched_in_auto = true;
                                    }
                                    no_overlap_since = None;
                                    sess.reached_bottom = false;
                                    sess.overlap_warning = false;
                                }
                                StitchOutcome::NoOverlap => {
                                    let now = std::time::Instant::now();
                                    let started = *no_overlap_since.get_or_insert(now);
                                    if now.duration_since(started)
                                        >= std::time::Duration::from_millis(450)
                                        && !sess.overlap_warning
                                    {
                                        sess.overlap_warning = true;
                                        emit_immediately = Some(sess.build_progress_event());
                                        dirty_preview = false;
                                    }
                                }
                                StitchOutcome::MaxHeightReached => {
                                    sess.auto_scrolling = false;
                                    sess.capturing = false;
                                    sess.max_height_reached = true;
                                    sess.overlap_warning = false;
                                    emit_immediately = Some(sess.build_progress_event());
                                    dirty_preview = false;
                                }
                                StitchOutcome::Unchanged => {}
                            }
                        }
                    }
                }
            }

            if let Some(ev) = emit_immediately {
                let _ = app_clone.emit_to("longshot", "longshot:progress", ev);
                last_preview_emit = std::time::Instant::now();
            } else if dirty_preview
                && last_preview_emit.elapsed() >= std::time::Duration::from_millis(120)
            {
                let ev = {
                    let guard = longshot_arc.lock();
                    guard
                        .as_ref()
                        .filter(|s| s.active)
                        .map(|s| s.build_progress_event())
                };
                if let Some(ev) = ev {
                    dirty_preview = false;
                    last_preview_emit = std::time::Instant::now();
                    let _ = app_clone.emit_to("longshot", "longshot:progress", ev);
                }
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn get_longshot_state(state: State<'_, AppState>) -> Option<LongshotProgressEvent> {
    let guard = state.longshot.lock();
    guard.as_ref().map(|s| s.build_progress_event())
}

#[tauri::command]
pub async fn set_longshot_auto_scroll(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    let refresh_region = if enabled {
        let guard = state.longshot.lock();
        match guard.as_ref() {
            Some(s) if s.frame_count == 1 && !s.auto_scrolling => Some((
                s.region.abs_x,
                s.region.abs_y,
                s.region.width,
                s.region.height,
            )),
            _ => None,
        }
    } else {
        None
    };

    let fresh_frame = if let Some((rx, ry, rw, rh)) = refresh_region {
        tokio::task::spawn_blocking(move || longshot::capture_region_rgba(rx, ry, rw, rh))
            .await
            .ok()
            .and_then(|r| r.ok())
    } else {
        None
    };

    let ev = {
        let mut guard = state.longshot.lock();
        let sess = guard
            .as_mut()
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        if let Some(frame) = fresh_frame {
            sess.reset_initial_frame(frame);
        }
        sess.auto_scrolling = enabled;
        if enabled {
            sess.capturing = true;
            sess.reached_bottom = false;
            sess.overlap_warning = false;
        }
        sess.build_progress_event()
    };
    let _ = app.emit_to("longshot", "longshot:progress", ev);
    Ok(())
}

#[tauri::command]
pub async fn set_longshot_capturing(
    app: AppHandle,
    state: State<'_, AppState>,
    capturing: bool,
) -> Result<(), String> {
    let ev = {
        let mut guard = state.longshot.lock();
        let sess = guard
            .as_mut()
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        sess.capturing = capturing;
        if !capturing {
            sess.auto_scrolling = false;
        } else {
            sess.overlap_warning = false;
        }
        sess.build_progress_event()
    };
    let _ = app.emit_to("longshot", "longshot:progress", ev);
    Ok(())
}

#[tauri::command]
pub async fn manual_capture_longshot_frame(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let (abs_x, abs_y, cw, ch) = {
        let guard = state.longshot.lock();
        let sess = guard
            .as_ref()
            .filter(|s| s.active)
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        (
            sess.region.abs_x,
            sess.region.abs_y,
            sess.region.width,
            sess.region.height,
        )
    };

    let curr_frame = tokio::task::spawn_blocking(move || {
        longshot::capture_region_rgba(abs_x, abs_y, cw, ch)
    })
    .await
    .map_err(|e| format!("Longshot capture worker error: {e}"))??;

    let ev = {
        let mut guard = state.longshot.lock();
        let sess = guard
            .as_mut()
            .filter(|s| s.active)
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        match stitch_frame(sess, curr_frame.clone()) {
            StitchOutcome::Stitched => {
                sess.overlap_warning = false;
                sess.reached_bottom = false;
            }
            StitchOutcome::NoOverlap => match sess.force_append_frame(curr_frame) {
                StitchOutcome::MaxHeightReached => {
                    sess.auto_scrolling = false;
                    sess.capturing = false;
                    sess.max_height_reached = true;
                    sess.overlap_warning = false;
                }
                _ => {
                    sess.overlap_warning = false;
                    sess.reached_bottom = false;
                }
            },
            StitchOutcome::MaxHeightReached => {
                sess.auto_scrolling = false;
                sess.capturing = false;
                sess.max_height_reached = true;
                sess.overlap_warning = false;
            }
            StitchOutcome::Unchanged => {}
        }

        sess.build_progress_event()
    };

    let _ = app.emit_to("longshot", "longshot:progress", ev);
    Ok(())
}

#[tauri::command]
pub async fn reset_longshot(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let (abs_x, abs_y, cw, ch) = {
        let guard = state.longshot.lock();
        let sess = guard
            .as_ref()
            .filter(|s| s.active)
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        (
            sess.region.abs_x,
            sess.region.abs_y,
            sess.region.width,
            sess.region.height,
        )
    };

    let frame = tokio::task::spawn_blocking(move || {
        longshot::capture_region_rgba(abs_x, abs_y, cw, ch)
    })
    .await
    .map_err(|e| format!("Longshot reset capture worker error: {e}"))??;

    let ev = {
        let mut guard = state.longshot.lock();
        let sess = guard
            .as_mut()
            .filter(|s| s.active)
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        sess.reset_initial_frame(frame);
        sess.build_progress_event()
    };

    let _ = app.emit_to("longshot", "longshot:progress", ev);
    Ok(())
}

async fn flush_final_longshot_frame(state: &State<'_, AppState>) {
    let target = {
        let guard = state.longshot.lock();
        guard
            .as_ref()
            .filter(|s| s.active && s.capturing && !s.max_height_reached)
            .map(|s| (s.region.abs_x, s.region.abs_y, s.region.width, s.region.height))
    };
    let Some((abs_x, abs_y, cw, ch)) = target else {
        return;
    };
    if let Ok(Ok(curr_frame)) =
        tokio::task::spawn_blocking(move || longshot::capture_region_rgba(abs_x, abs_y, cw, ch))
            .await
    {
        let mut guard = state.longshot.lock();
        if let Some(sess) = guard
            .as_mut()
            .filter(|s| s.active && s.capturing && !s.max_height_reached)
        {
            let (q_mean, q_max) = longshot::frame_quick_diff(&sess.prev_frame, &curr_frame, cw, ch);
            if q_mean >= 0.12 || q_max >= 2.0 {
                let _ = stitch_frame(sess, curr_frame);
            }
        }
    }
}

#[tauri::command]
pub async fn cancel_longshot(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    close_longshot_border();
    if let Some(mut sess) = state.longshot.lock().take() {
        sess.active = false;
    }
    if let Some(win) = app.get_webview_window("longshot") {
        let _ = win.destroy();
    }
    trim_process_memory();
    Ok(())
}

#[tauri::command]
pub async fn copy_longshot(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    flush_final_longshot_frame(&state).await;
    close_longshot_border();
    let (rgba, w, h) = {
        let mut sess = state
            .longshot
            .lock()
            .take()
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        sess.active = false;
        sess.compose_full_rgba()
    };

    if let Some(win) = app.get_webview_window("longshot") {
        let _ = win.destroy();
    }

    let mut cb = Clipboard::new().map_err(|e| format!("Clipboard error: {e}"))?;
    cb.set_image(ImageData {
        width: w as usize,
        height: h as usize,
        bytes: Cow::Owned(rgba),
    })
    .map_err(|e| format!("Clipboard image write error: {e}"))?;

    trim_process_memory();
    Ok(())
}

#[tauri::command]
pub async fn save_longshot_file(
    app: AppHandle,
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<Option<String>, String> {
    flush_final_longshot_frame(&state).await;
    close_longshot_border();
    let (rgba, w, h) = {
        let mut sess = state
            .longshot
            .lock()
            .take()
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        sess.active = false;
        sess.compose_full_rgba()
    };

    if let Some(win) = app.get_webview_window("longshot") {
        let _ = win.destroy();
    }
    trim_process_memory();

    let png_bytes = encode_rgba_png(&rgba, w, h, false)?;
    let default_dir = app
        .path()
        .picture_dir()
        .ok()
        .or_else(|| app.path().desktop_dir().ok());

    let chosen = tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_file_name(&suggested_name)
            .add_filter("PNG Image", &["png"])
            .add_filter("JPEG Image", &["jpg", "jpeg"]);
        if let Some(dir) = default_dir {
            dialog = dialog.set_directory(dir);
        }
        dialog.save_file()
    })
    .await
    .map_err(|e| format!("Save dialog worker error: {e}"))?;

    let Some(path) = chosen else {
        return Ok(None);
    };

    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let bytes_to_write = if ext == "jpg" || ext == "jpeg" {
        png_bytes_to_jpeg(&png_bytes)?
    } else {
        png_bytes
    };

    std::fs::write(&path, &bytes_to_write)
        .map_err(|e| format!("Failed to save long screenshot file: {e}"))?;

    Ok(Some(path.to_string_lossy().to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LongshotActionRequest {
    pub session_id: String,
    pub action_id: String,
    pub action_name: String,
    pub is_built_in: bool,
    pub icon: Option<String>,
    pub prompt: Option<String>,
    pub model_provider_id: Option<String>,
    pub model_id: Option<String>,
}

#[tauri::command]
pub async fn submit_longshot_action(
    app: AppHandle,
    state: State<'_, AppState>,
    request: LongshotActionRequest,
) -> Result<(), String> {
    flush_final_longshot_frame(&state).await;
    close_longshot_border();
    let (rgba, w, h) = {
        let mut sess = state
            .longshot
            .lock()
            .take()
            .ok_or_else(|| "No active long screenshot session".to_string())?;
        sess.active = false;
        sess.compose_full_rgba()
    };

    if let Some(win) = app.get_webview_window("longshot") {
        let _ = win.destroy();
    }
    trim_process_memory();

    let b64 = encode_rgba_for_vision(&rgba, w, h)?;

    let payload = ActionTriggerPayload {
        session_id: request.session_id,
        action_id: request.action_id,
        action_name: request.action_name,
        is_built_in: request.is_built_in,
        icon: request.icon,
        prompt: request.prompt,
        selected_text: String::new(),
        program_name: "longshot".to_string(),
        model_provider_id: request.model_provider_id,
        model_id: request.model_id,
        image_base64: Some(b64),
        image_mime: Some("image/png".to_string()),
    };

    open_action_window_internal(&app, &state, payload, false)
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
