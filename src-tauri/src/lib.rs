mod commands;
mod config;
mod llm;
mod selection;
mod tray;

use commands::{
    close_action_window, copy_to_clipboard, fetch_provider_models, get_config, hide_toolbar,
    minimize_action_window, open_action_window, open_test_toolbar, pin_action_window,
    resize_toolbar, save_action_window_size, save_config, show_settings_window, start_llm_stream,
    stop_llm_stream, test_provider_connection, trigger_selection_capture, AppState,
};
use config::load_config;
use llm::LlmManager;
use parking_lot::RwLock;
use selection::{init_selection_monitor, trigger_manual_capture};
use std::sync::Arc;
use tauri::{Manager, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .setup(|app| {
            let handle = app.handle().clone();
            let initial_config = load_config(&handle);
            let config_arc = Arc::new(RwLock::new(initial_config.clone()));
            let llm_arc = Arc::new(LlmManager::new());

            let cfg_for_shortcut = config_arc.clone();
            app.handle().plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(move |app, _shortcut, event| {
                        if event.state() == ShortcutState::Pressed {
                            trigger_manual_capture(app.clone(), cfg_for_shortcut.clone());
                        }
                    })
                    .build(),
            )?;

            app.manage(AppState {
                config: config_arc.clone(),
                llm: llm_arc,
            });

            tray::setup_tray(&handle, config_arc.clone())?;
            commands::sync_global_shortcut(&handle, &initial_config);
            init_selection_monitor(handle.clone(), config_arc);

            let launched_minimized = std::env::args().any(|a| a == "--minimized")
                || initial_config.general.start_minimized;
            if launched_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let label = window.label();
                if label == "main" || label == "action" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            hide_toolbar,
            resize_toolbar,
            trigger_selection_capture,
            open_test_toolbar,
            open_action_window,
            pin_action_window,
            close_action_window,
            minimize_action_window,
            save_action_window_size,
            copy_to_clipboard,
            show_settings_window,
            start_llm_stream,
            stop_llm_stream,
            fetch_provider_models,
            test_provider_connection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
