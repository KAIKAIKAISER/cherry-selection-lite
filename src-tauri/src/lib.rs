mod autostart;
mod commands;
mod config;
mod llm;
mod longshot;
mod screenshot;
mod selection;
mod tray;
mod windows_mgr;

use commands::{
    cancel_longshot, cancel_screenshot, close_action_window, copy_longshot,
    copy_screenshot_region, copy_to_clipboard, fetch_provider_models, get_config,
    get_detected_system_proxy, get_longshot_state, get_pending_action, get_pending_toolbar,
    get_screenshot_preview, get_screenshot_rgba, get_screenshot_shortcut_error, hide_toolbar,
    manual_capture_longshot_frame, minimize_action_window, open_action_window, open_test_toolbar,
    pin_action_window, reset_longshot, resize_toolbar, save_action_window_size, save_config,
    save_longshot_file, save_screenshot_file, set_longshot_auto_scroll, set_longshot_capturing,
    show_screenshot_overlay, show_settings_window, start_llm_stream, start_long_screenshot,
    start_screenshot_capture,
    stop_llm_stream, submit_longshot_action, submit_screenshot_action, test_provider_connection,
    trigger_screenshot_internal, trigger_selection_capture, AppState,
};
use config::load_config;
use llm::LlmManager;
use parking_lot::{Mutex, RwLock};
use selection::{init_selection_monitor, trigger_manual_capture};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn request_app_exit(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            windows_mgr::open_or_focus_main_window(app);
        }))
        .setup(|app| {
            let handle = app.handle().clone();
            let mut initial_config = load_config(&handle);
            autostart::reconcile_on_startup(&handle, &mut initial_config);
            let config_arc = Arc::new(RwLock::new(initial_config.clone()));
            let llm_arc = Arc::new(LlmManager::new());

            let cfg_for_shortcut = config_arc.clone();
            app.handle().plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(move |app, shortcut, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        let (is_screenshot, screenshot_enabled) = {
                            let cfg = cfg_for_shortcut.read();
                            let matches = cfg
                                .selection
                                .screenshot_shortcut
                                .trim()
                                .parse::<Shortcut>()
                                .map(|sc| sc == *shortcut)
                                .unwrap_or(false);
                            (matches, cfg.selection.screenshot_enabled)
                        };
                        if is_screenshot && screenshot_enabled {
                            let app_clone = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = trigger_screenshot_internal(app_clone).await;
                            });
                        } else {
                            trigger_manual_capture(app.clone(), cfg_for_shortcut.clone());
                        }
                    })
                    .build(),
            )?;

            app.manage(AppState {
                config: config_arc.clone(),
                llm: llm_arc,
                pending_toolbar: Mutex::new(None),
                pending_action: Mutex::new(None),
                pending_screenshot: Mutex::new(None),
                screenshot_shortcut_error: Mutex::new(None),
                longshot: Arc::new(Mutex::new(None)),
            });

            tray::setup_tray(&handle, config_arc.clone())?;
            commands::sync_global_shortcut(&handle, &initial_config);
            init_selection_monitor(handle.clone(), config_arc);

            let launched_minimized = std::env::args().any(|a| a == "--minimized")
                || initial_config.general.start_minimized;
            if !launched_minimized {
                windows_mgr::open_or_focus_main_window(&handle);
            }

            Ok(())
        })
        .on_window_event(|_window, event| {
            if let WindowEvent::Destroyed = event {
                windows_mgr::trim_process_memory();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            get_pending_toolbar,
            get_pending_action,
            get_detected_system_proxy,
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
            start_screenshot_capture,
            get_screenshot_preview,
            get_screenshot_rgba,
            show_screenshot_overlay,
            get_screenshot_shortcut_error,
            cancel_screenshot,
            copy_screenshot_region,
            save_screenshot_file,
            submit_screenshot_action,
            start_long_screenshot,
            get_longshot_state,
            set_longshot_auto_scroll,
            set_longshot_capturing,
            manual_capture_longshot_frame,
            reset_longshot,
            cancel_longshot,
            copy_longshot,
            save_longshot_file,
            submit_longshot_action,
            start_llm_stream,
            stop_llm_stream,
            fetch_provider_models,
            test_provider_connection,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !QUITTING.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
    });
}
