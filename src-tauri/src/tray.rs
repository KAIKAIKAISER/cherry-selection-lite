use crate::config::{save_config_to_disk, AppConfig};
use parking_lot::RwLock;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub struct TrayState {
    pub toggle_item: MenuItem<Wry>,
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
        let _ = tray_state
            .toggle_item
            .set_text(toggle_label(config.selection.enabled, &config.general.language));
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

    let menu = Menu::with_items(app, &[&open_item, &toggle_item, &quit_item])?;
    app.manage(TrayState {
        toggle_item: toggle_item.clone(),
    });

    let cfg_menu = config.clone();
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Cherry Selection Lite")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open_settings" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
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
                app.exit(0);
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
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
