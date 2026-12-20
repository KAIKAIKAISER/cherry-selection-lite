use crate::config::{save_config_to_disk, AppConfig};
use parking_lot::RwLock;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub struct TrayState {
    pub open_item: MenuItem<Wry>,
    pub screenshot_item: MenuItem<Wry>,
    pub toggle_item: MenuItem<Wry>,
    pub quit_item: MenuItem<Wry>,
}

fn toggle_label(enabled: bool, lang: &str) -> &'static str {
    if lang.starts_with("en") {
        if enabled {
            "Pause Selection Assistant"
        } else {
            "Enable Selection Assistant"
        }
    } else if enabled {
        "暂停划词助手"
    } else {
        "启用划词助手"
    }
}

pub fn update_tray_labels(app: &AppHandle, config: &AppConfig) {
    if let Some(tray_state) = app.try_state::<TrayState>() {
        let is_en = config.general.language.starts_with("en");
        let _ = tray_state
            .open_item
            .set_text(if is_en { "Open Settings" } else { "打开设置" });
        let _ = tray_state.screenshot_item.set_text(if is_en {
            "Capture Screenshot"
        } else {
            "截图识别 / 翻译"
        });
        let _ = tray_state
            .toggle_item
            .set_text(toggle_label(config.selection.enabled, &config.general.language));
        let _ = tray_state
            .quit_item
            .set_text(if is_en { "Quit" } else { "退出" });
    }
}

pub fn setup_tray(app: &AppHandle, config: Arc<RwLock<AppConfig>>) -> tauri::Result<()> {
    let (enabled, lang) = {
        let cfg = config.read();
        (cfg.selection.enabled, cfg.general.language.clone())
    };
    let is_en = lang.starts_with("en");

    let open_item = MenuItem::with_id(
        app,
        "open_settings",
        if is_en { "Open Settings" } else { "打开设置" },
        true,
        None::<&str>,
    )?;
    let screenshot_item = MenuItem::with_id(
        app,
        "capture_screenshot",
        if is_en {
            "Capture Screenshot"
        } else {
            "截图识别 / 翻译"
        },
        true,
        None::<&str>,
    )?;
    let toggle_item = MenuItem::with_id(
        app,
        "toggle_selection",
        toggle_label(enabled, &lang),
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(
        app,
        "quit",
        if is_en { "Quit" } else { "退出" },
        true,
        None::<&str>,
    )?;

    let menu = Menu::with_items(app, &[&open_item, &screenshot_item, &toggle_item, &quit_item])?;
    app.manage(TrayState {
        open_item,
        screenshot_item,
        toggle_item,
        quit_item,
    });

    let cfg_menu = config.clone();
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Cherry Selection Lite")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open_settings" => {
                crate::windows_mgr::open_or_focus_main_window(app);
            }
            "capture_screenshot" => {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    // Brief delay so the tray context menu finishes closing before screen capture
                    tokio::time::sleep(std::time::Duration::from_millis(180)).await;
                    let _ = crate::commands::trigger_screenshot_internal(app_clone).await;
                });
            }
            "toggle_selection" => {
                let updated = {
                    let mut cfg = cfg_menu.write();
                    cfg.selection.enabled = !cfg.selection.enabled;
                    cfg.clone()
                };
                let _ = save_config_to_disk(app, &updated);
                update_tray_labels(app, &updated);
                let _ = app.emit("config:updated", updated);
            }
            "quit" => {
                crate::request_app_exit(app);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::windows_mgr::open_or_focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = crate::windows_mgr::app_icon() {
        builder = builder.icon(icon);
    } else if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
