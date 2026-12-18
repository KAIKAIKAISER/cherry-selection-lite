use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(windows)]
const WEBVIEW_LOW_MEM_ARGS: &str = "--disable-gpu --renderer-process-limit=1 --disable-background-networking --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate";

pub fn trim_process_memory() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

pub fn open_or_focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }

    let builder = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::App("index.html?window=main".into()),
    )
    .title("Cherry Selection Lite")
    .inner_size(960.0, 680.0)
    .min_inner_size(780.0, 560.0)
    .center()
    .resizable(true)
    .visible(true);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_LOW_MEM_ARGS);

    if let Ok(win) = builder.build() {
        if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png")) {
            let _ = win.set_icon(icon);
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn ensure_toolbar_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(win) = app.get_webview_window("toolbar") {
        return Some(win);
    }

    let builder = WebviewWindowBuilder::new(
        app,
        "toolbar",
        WebviewUrl::App("index.html?window=toolbar".into()),
    )
    .title("Selection Toolbar")
    .inner_size(380.0, 44.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(false)
    .focused(false)
    .visible(false);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_LOW_MEM_ARGS);

    builder.build().ok()
}

pub fn ensure_action_window(
    app: &AppHandle,
    width: f64,
    height: f64,
    pinned: bool,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("action") {
        return Ok(existing);
    }

    let builder = WebviewWindowBuilder::new(
        app,
        "action",
        WebviewUrl::App("index.html?window=action".into()),
    )
    .title("Selection Action")
    .inner_size(width, height)
    .min_inner_size(360.0, 260.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(pinned)
    .shadow(false)
    .resizable(true)
    .visible(false);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_LOW_MEM_ARGS);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create action window: {e}"))?;
    if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png")) {
        let _ = win.set_icon(icon);
    }
    Ok(win)
}
