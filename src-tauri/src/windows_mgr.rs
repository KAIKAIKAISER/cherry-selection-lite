#[cfg(windows)]
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::OnceLock;
use tauri::image::Image;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[cfg(windows)]
const WEBVIEW_LOW_MEM_ARGS: &str = "--disable-gpu --renderer-process-limit=1 --disable-background-networking --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate";

static CACHED_ICON: OnceLock<Option<Image<'static>>> = OnceLock::new();
#[cfg(windows)]
static LONGSHOT_BORDER_THREAD_ID: AtomicU32 = AtomicU32::new(0);
#[cfg(windows)]
static LONGSHOT_BORDER_GEN: AtomicU64 = AtomicU64::new(0);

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

#[cfg(windows)]
unsafe extern "system" fn longshot_border_wnd_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{COLORREF, LRESULT, RECT};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, HGDIOBJ, PAINTSTRUCT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, GetClientRect, WM_ERASEBKGND, WM_PAINT,
    };

    match msg {
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            let mut rc = RECT::default();
            let _ = GetClientRect(hwnd, &mut rc);
            // #059669 (brand emerald) in Win32 COLORREF (0x00BBGGRR)
            let brush = CreateSolidBrush(COLORREF(0x0069_9605));
            if !brush.is_invalid() {
                let _ = FillRect(hdc, &rc, brush);
                let _ = DeleteObject(HGDIOBJ(brush.0));
            }
            let _ = EndPaint(hwnd, &ps);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

#[cfg(windows)]
pub fn close_longshot_border() {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};

    LONGSHOT_BORDER_GEN.fetch_add(1, Ordering::SeqCst);
    let tid = LONGSHOT_BORDER_THREAD_ID.swap(0, Ordering::SeqCst);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
}

#[cfg(windows)]
pub fn show_longshot_border(abs_x: i32, abs_y: i32, width: u32, height: u32) {
    use windows::core::w;
    use windows::Win32::Foundation::{HINSTANCE, HWND};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetMessageW, RegisterClassW,
        SetWindowDisplayAffinity, TranslateMessage, MSG, WINDOW_DISPLAY_AFFINITY, WNDCLASSW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
    };

    close_longshot_border();
    let my_gen = LONGSHOT_BORDER_GEN.load(Ordering::SeqCst);

    std::thread::spawn(move || unsafe {
        if LONGSHOT_BORDER_GEN.load(Ordering::SeqCst) != my_gen {
            return;
        }

        let class_name = w!("CherryLongshotBorder");
        let wc = WNDCLASSW {
            lpfnWndProc: Some(longshot_border_wnd_proc),
            hInstance: HINSTANCE::default(),
            lpszClassName: class_name,
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        let ex_style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE;
        let style = WS_POPUP | WS_VISIBLE;
        let w = width as i32;
        let h = height as i32;

        // 4 thin 2px border strips placed 2px outside the capture region
        let specs = [
            (abs_x - 2, abs_y - 2, w + 4, 2), // top
            (abs_x - 2, abs_y + h, w + 4, 2), // bottom
            (abs_x - 2, abs_y, 2, h),         // left
            (abs_x + w, abs_y, 2, h),         // right
        ];

        let mut hwnds: Vec<HWND> = Vec::with_capacity(4);
        for (x, y, bw, bh) in specs {
            if let Ok(hwnd) = CreateWindowExW(
                ex_style,
                class_name,
                w!(""),
                style,
                x,
                y,
                bw,
                bh,
                None,
                None,
                None,
                None,
            ) {
                let _ = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0x0000_0011));
                hwnds.push(hwnd);
            }
        }

        let tid = GetCurrentThreadId();
        if LONGSHOT_BORDER_GEN.load(Ordering::SeqCst) == my_gen {
            LONGSHOT_BORDER_THREAD_ID.store(tid, Ordering::SeqCst);
            // Re-check after storing tid in case close_longshot_border ran concurrently
            if LONGSHOT_BORDER_GEN.load(Ordering::SeqCst) == my_gen {
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            let _ = LONGSHOT_BORDER_THREAD_ID.compare_exchange(
                tid,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
        }

        for hwnd in hwnds {
            let _ = DestroyWindow(hwnd);
        }
    });
}

#[cfg(not(windows))]
pub fn close_longshot_border() {}

#[cfg(not(windows))]
pub fn show_longshot_border(_abs_x: i32, _abs_y: i32, _width: u32, _height: u32) {}

/// Opens the enlarged floating live-preview Long Screenshot window excluded from capture (`WDA_EXCLUDEFROMCAPTURE`).
pub fn open_longshot_window(
    app: &AppHandle,
    capture_abs_x: i32,
    capture_abs_y: i32,
    capture_w: u32,
    capture_h: u32,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("longshot") {
        let _ = existing.destroy();
    }

    let logical_w = 640.0f64;
    let logical_h = 960.0f64;

    let builder = WebviewWindowBuilder::new(
        app,
        "longshot",
        WebviewUrl::App("index.html?window=longshot".into()),
    )
    .title("Long Screenshot")
    .inner_size(logical_w, logical_h)
    .min_inner_size(460.0, 520.0)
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
        use std::mem::size_of;
        use windows::Win32::Foundation::{HWND, POINT};
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, SetWindowDisplayAffinity, SetWindowPos, HWND_TOPMOST, SWP_SHOWWINDOW,
            WINDOW_DISPLAY_AFFINITY,
        };
        let scale = win.scale_factor().unwrap_or(1.0);
        if let Ok(raw) = win.hwnd() {
            let hwnd = HWND((raw.0 as usize) as *mut c_void);
            unsafe {
                let mut cursor = POINT { x: 0, y: 0 };
                let got_cursor = GetCursorPos(&mut cursor).is_ok();
                let anchor_pt = if got_cursor {
                    cursor
                } else {
                    POINT {
                        x: capture_abs_x + capture_w as i32,
                        y: capture_abs_y,
                    }
                };

                let hmon = MonitorFromPoint(anchor_pt, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO {
                    cbSize: size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                let (work_l, work_t, work_r, work_b) = if GetMonitorInfoW(hmon, &mut mi).as_bool() {
                    (
                        mi.rcWork.left,
                        mi.rcWork.top,
                        mi.rcWork.right,
                        mi.rcWork.bottom,
                    )
                } else {
                    (0, 0, 1920, 1040)
                };

                let mon_w = (work_r - work_l).max(400);
                let mon_h = (work_b - work_t).max(400);
                let phys_w = ((logical_w * scale).round() as i32)
                    .min(mon_w - 40)
                    .max(460);
                let phys_h = ((logical_h * scale).round() as i32)
                    .min(mon_h - 40)
                    .max(480);

                let right_x = anchor_pt.x + 16;
                let pos_x = if right_x + phys_w <= work_r - 8 {
                    right_x
                } else {
                    (anchor_pt.x - phys_w - 16).max(work_l + 8)
                };
                let pos_y = (anchor_pt.y - 24).clamp(work_t + 8, (work_b - phys_h - 8).max(work_t + 8));

                // WDA_EXCLUDEFROMCAPTURE (0x11): never captured by BitBlt during scroll stitching
                let _ = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0x0000_0011));
                let _ = SetWindowPos(hwnd, HWND_TOPMOST, pos_x, pos_y, phys_w, phys_h, SWP_SHOWWINDOW);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = win.set_position(PhysicalPosition::new(capture_abs_x + capture_w as i32 + 12, capture_abs_y));
        let _ = win.show();
    }

    show_longshot_border(capture_abs_x, capture_abs_y, capture_w, capture_h);
    let _ = win.show();
    let _ = win.set_focus();
    Ok(win)
}
