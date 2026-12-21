use std::sync::OnceLock;
use tauri::image::Image;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(windows)]
const WEBVIEW_LOW_MEM_ARGS: &str = "--disable-gpu --renderer-process-limit=1 --disable-background-networking --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate";

static CACHED_ICON: OnceLock<Option<Image<'static>>> = OnceLock::new();

pub fn app_icon() -> Option<Image<'static>> {
    CACHED_ICON
        .get_or_init(|| Image::from_bytes(include_bytes!("../icons/128x128.png")).ok())
        .clone()
}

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
        if let Some(icon) = app_icon() {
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
    if let Some(icon) = app_icon() {
        let _ = win.set_icon(icon);
    }
    Ok(win)
}

#[cfg(windows)]
fn configure_screenshot_hwnd(win: &WebviewWindow, phys_x: i32, phys_y: i32, phys_w: u32, phys_h: u32, show: bool) {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    };

    if let Ok(raw) = win.hwnd() {
        let hwnd = HWND((raw.0 as usize) as *mut c_void);
        unsafe {
            let disable_transitions: i32 = 1;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                &disable_transitions as *const i32 as *const c_void,
                size_of::<i32>() as u32,
            );
            let flags = if show {
                SWP_SHOWWINDOW
            } else {
                SWP_FRAMECHANGED | SWP_NOACTIVATE
            };
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                phys_x,
                phys_y,
                phys_w as i32,
                phys_h as i32,
                flags,
            );
        }
    }
}

/// Prepares (or reuses) the hidden screenshot overlay aligned to physical virtual-screen pixels.
/// Returns `(window, was_reused)`. Never shows the window until frontend finishes painting the frame.
pub fn prepare_screenshot_overlay(
    app: &AppHandle,
    phys_x: i32,
    phys_y: i32,
    phys_w: u32,
    phys_h: u32,
) -> Result<(WebviewWindow, bool), String> {
    if let Some(existing) = app.get_webview_window("screenshot") {
        let _ = existing.set_position(PhysicalPosition::new(phys_x, phys_y));
        let _ = existing.set_size(PhysicalSize::new(phys_w, phys_h));
        #[cfg(windows)]
        configure_screenshot_hwnd(&existing, phys_x, phys_y, phys_w, phys_h, false);
        return Ok((existing, true));
    }

    let builder = WebviewWindowBuilder::new(
        app,
        "screenshot",
        WebviewUrl::App("index.html?window=screenshot".into()),
    )
    .title("Screenshot Overlay")
    .decorations(false)
    .transparent(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(false)
    .visible(false);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_LOW_MEM_ARGS);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create screenshot overlay: {e}"))?;
    let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
    let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
    #[cfg(windows)]
    configure_screenshot_hwnd(&win, phys_x, phys_y, phys_w, phys_h, false);
    Ok((win, false))
}

/// Reveals the already-painted screenshot overlay cleanly with DWM transitions disabled.
pub fn reveal_screenshot_overlay(
    app: &AppHandle,
    phys_x: i32,
    phys_y: i32,
    phys_w: u32,
    phys_h: u32,
) -> Result<(), String> {
    let win = app
        .get_webview_window("screenshot")
        .ok_or_else(|| "Screenshot window not found".to_string())?;
    #[cfg(windows)]
    configure_screenshot_hwnd(&win, phys_x, phys_y, phys_w, phys_h, true);
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

/// Opens the floating live-preview Long Screenshot window excluded from capture (`WDA_EXCLUDEFROMCAPTURE`).
pub fn open_longshot_window(
    app: &AppHandle,
    capture_abs_x: i32,
    capture_abs_y: i32,
    capture_w: u32,
    _capture_h: u32,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("longshot") {
        let _ = existing.destroy();
    }

    let win_w = 420i32;
    let mut win_h = 640i32;

    let (pos_x, pos_y) = {
        #[cfg(windows)]
        unsafe {
            use windows::Win32::Foundation::POINT;
            use windows::Win32::UI::WindowsAndMessaging::{
                GetCursorPos, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
                SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
            };
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vr = vx + GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vb = vy + GetSystemMetrics(SM_CYVIRTUALSCREEN);
            win_h = win_h.min((vb - vy - 40).max(420));
            let mut cursor = POINT { x: 0, y: 0 };
            if GetCursorPos(&mut cursor).is_ok() {
                // Anchor right next to the user's current cursor so it never needs hunting
                let right_x = cursor.x + 16;
                let px = if right_x + win_w <= vr - 8 {
                    right_x
                } else {
                    (cursor.x - win_w - 16).max(vx + 8)
                };
                let py = (cursor.y - 24).clamp(vy + 8, (vb - win_h - 8).max(vy + 8));
                (px, py)
            } else {
                let right_x = capture_abs_x + capture_w as i32 + 12;
                let px = if right_x + win_w <= vr - 8 {
                    right_x
                } else {
                    (capture_abs_x - win_w - 12).max(vx + 8)
                };
                let py = capture_abs_y.clamp(vy + 8, (vb - win_h - 8).max(vy + 8));
                (px, py)
            }
        }
        #[cfg(not(windows))]
        {
            (capture_abs_x + capture_w as i32 + 12, capture_abs_y)
        }
    };

    let builder = WebviewWindowBuilder::new(
        app,
        "longshot",
        WebviewUrl::App("index.html?window=longshot".into()),
    )
    .title("Long Screenshot")
    .inner_size(win_w as f64, win_h as f64)
    .min_inner_size(320.0, 400.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(true)
    .visible(false);

    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_LOW_MEM_ARGS);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create longshot window: {e}"))?;

    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowDisplayAffinity, SetWindowPos, HWND_TOPMOST, SWP_NOSIZE, SWP_SHOWWINDOW,
            WINDOW_DISPLAY_AFFINITY,
        };
        if let Ok(raw) = win.hwnd() {
            let hwnd = HWND((raw.0 as usize) as *mut c_void);
            unsafe {
                // WDA_EXCLUDEFROMCAPTURE (0x11): never captured by BitBlt during auto/manual scroll
                let _ = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0x0000_0011));
                let _ = SetWindowPos(hwnd, HWND_TOPMOST, pos_x, pos_y, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = win.set_position(PhysicalPosition::new(pos_x, pos_y));
        let _ = win.show();
    }

    let _ = win.show();
    let _ = win.set_focus();
    Ok(win)
}
