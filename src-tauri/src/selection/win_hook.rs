use crate::commands::AppState;
use crate::config::AppConfig;
use crate::selection::ToolbarShowPayload;
use crate::windows_mgr::{ensure_toolbar_window, trim_process_memory};
use arboard::{Clipboard, ImageData};
use parking_lot::{Mutex, RwLock};
use std::borrow::Cow;
use std::ffi::c_void;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, MAX_PATH, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_C, VK_CONTROL, VK_ESCAPE, VK_LCONTROL, VK_RCONTROL,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetCursorPos, GetForegroundWindow, GetMessageW,
    GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, SetWindowLongW, SetWindowPos,
    SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, GWL_EXSTYLE, HWND_TOPMOST,
    KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_SHOWWINDOW, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MBUTTONDOWN, WM_RBUTTONDOWN, WM_SYSKEYDOWN, WM_SYSKEYUP, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW,
};

#[derive(Debug, Clone)]
enum HookEvent {
    MouseDown { x: i32, y: i32 },
    MouseRightOrMiddleDown { x: i32, y: i32 },
    MouseUp { x: i32, y: i32 },
    CtrlDown,
    CtrlUp,
    OtherKeyDown,
    EscapePressed,
}

static HOOK_TX: OnceLock<Sender<HookEvent>> = OnceLock::new();
static LAST_TOOLBAR_POS: Mutex<Option<(i32, i32)>> = Mutex::new(None);
static TOOLBAR_VISIBLE: Mutex<bool> = Mutex::new(false);
static TOOLBAR_IDLE_GEN: AtomicU64 = AtomicU64::new(0);
static CTRL_HOLD_GEN: AtomicU64 = AtomicU64::new(0);
static CTRL_IS_DOWN: AtomicBool = AtomicBool::new(false);
static CTRL_COMBO_USED: AtomicBool = AtomicBool::new(false);
static PENDING_CTRL_POS: Mutex<Option<((i32, i32), Instant)>> = Mutex::new(None);
static CAPTURING: AtomicBool = AtomicBool::new(false);

pub fn get_last_toolbar_pos() -> Option<(i32, i32)> {
    *LAST_TOOLBAR_POS.lock()
}

fn to_win_hwnd(win: &tauri::WebviewWindow) -> Option<HWND> {
    let raw = win.hwnd().ok()?;
    let ptr = (raw.0 as usize) as *mut c_void;
    Some(HWND(ptr))
}

fn point_in_toolbar(app: &AppHandle, x: i32, y: i32) -> bool {
    if !*TOOLBAR_VISIBLE.lock() {
        return false;
    }
    let Some(win) = app.get_webview_window("toolbar") else {
        return false;
    };
    let Some(hwnd) = to_win_hwnd(&win) else {
        return false;
    };
    let mut rect = RECT::default();
    unsafe {
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            return x >= rect.left - 4
                && x <= rect.right + 4
                && y >= rect.top - 4
                && y <= rect.bottom + 4;
        }
    }
    false
}

pub fn hide_toolbar(app: &AppHandle) {
    *TOOLBAR_VISIBLE.lock() = false;
    let gen = TOOLBAR_IDLE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(win) = app.get_webview_window("toolbar") {
        if let Some(hwnd) = to_win_hwnd(&win) {
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW,
                );
            }
        }
        let _ = win.hide();
    }

    let app_clone = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(20));
        if TOOLBAR_IDLE_GEN.load(Ordering::SeqCst) == gen && !*TOOLBAR_VISIBLE.lock() {
            if let Some(win) = app_clone.get_webview_window("toolbar") {
                let _ = win.destroy();
            }
            trim_process_memory();
        }
    });
}

pub fn show_toolbar_at(app: &AppHandle, payload: ToolbarShowPayload, cursor_x: i32, cursor_y: i32) {
    TOOLBAR_IDLE_GEN.fetch_add(1, Ordering::SeqCst);

    if let Some(state) = app.try_state::<AppState>() {
        *state.pending_toolbar.lock() = Some(payload.clone());
    }

    let Some(win) = ensure_toolbar_window(app) else {
        return;
    };
    let Some(hwnd) = to_win_hwnd(&win) else {
        return;
    };

    // Estimate toolbar bounds for clamping before emission
    let mut rect = RECT::default();
    let (tb_w, tb_h) = unsafe {
        if GetWindowRect(hwnd, &mut rect).is_ok() && rect.right > rect.left && rect.bottom > rect.top {
            (rect.right - rect.left, rect.bottom - rect.top)
        } else {
            (380, 44)
        }
    };

    let (x, y) = clamp_toolbar_to_monitor(cursor_x, cursor_y, tb_w, tb_h);
    *LAST_TOOLBAR_POS.lock() = Some((x, y));
    *TOOLBAR_VISIBLE.lock() = true;

    let mut payload = payload;
    payload.x = x;
    payload.y = y;
    if let Some(state) = app.try_state::<AppState>() {
        *state.pending_toolbar.lock() = Some(payload.clone());
    }
    let _ = app.emit_to("toolbar", "selection:toolbar-show", payload);

    unsafe {
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        let desired = ex_style | (WS_EX_NOACTIVATE.0 as i32) | (WS_EX_TOOLWINDOW.0 as i32);
        if ex_style != desired {
            SetWindowLongW(hwnd, GWL_EXSTYLE, desired);
        }
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

fn clamp_toolbar_to_monitor(cursor_x: i32, cursor_y: i32, tb_w: i32, tb_h: i32) -> (i32, i32) {
    let pt = POINT {
        x: cursor_x,
        y: cursor_y,
    };
    let mut mi = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let (left, top, right, bottom) = unsafe {
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if GetMonitorInfoW(hmon, &mut mi).as_bool() {
            (
                mi.rcWork.left,
                mi.rcWork.top,
                mi.rcWork.right,
                mi.rcWork.bottom,
            )
        } else {
            (0, 0, 1920, 1040)
        }
    };

    let mut x = cursor_x - tb_w / 2;
    let mut y = cursor_y - tb_h - 14;
    if y < top + 8 {
        y = cursor_y + 18;
    }
    if x < left + 8 {
        x = left + 8;
    }
    if x + tb_w > right - 8 {
        x = (right - 8 - tb_w).max(left + 8);
    }
    if y + tb_h > bottom - 8 {
        y = (bottom - 8 - tb_h).max(top + 8);
    }
    (x, y)
}

pub fn compute_action_window_pos(
    _app: &AppHandle,
    follow_toolbar: bool,
    width: i32,
    height: i32,
) -> (i32, i32) {
    let anchor = if follow_toolbar {
        *LAST_TOOLBAR_POS.lock()
    } else {
        None
    };

    let pt = if let Some((tx, ty)) = anchor {
        POINT { x: tx, y: ty }
    } else {
        let mut p = POINT { x: 400, y: 300 };
        unsafe {
            let _ = GetCursorPos(&mut p);
        }
        p
    };

    let mut mi = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let (left, top, right, bottom) = unsafe {
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if GetMonitorInfoW(hmon, &mut mi).as_bool() {
            (
                mi.rcWork.left,
                mi.rcWork.top,
                mi.rcWork.right,
                mi.rcWork.bottom,
            )
        } else {
            (0, 0, 1920, 1040)
        }
    };

    let (mut x, mut y) = if let Some((tx, ty)) = anchor {
        (tx, ty + 42)
    } else {
        (left + (right - left - width) / 2, top + (bottom - top - height) / 2)
    };

    if x + width > right - 12 {
        x = (right - 12 - width).max(left + 12);
    }
    if y + height > bottom - 12 {
        y = (bottom - 12 - height).max(top + 12);
    }
    if x < left + 12 {
        x = left + 12;
    }
    if y < top + 12 {
        y = top + 12;
    }
    (x, y)
}

unsafe extern "system" fn mouse_proc(ncode: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if ncode >= 0 {
        let ms = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        if let Some(tx) = HOOK_TX.get() {
            match msg {
                WM_LBUTTONDOWN => {
                    let _ = tx.send(HookEvent::MouseDown {
                        x: ms.pt.x,
                        y: ms.pt.y,
                    });
                }
                WM_LBUTTONUP => {
                    let _ = tx.send(HookEvent::MouseUp {
                        x: ms.pt.x,
                        y: ms.pt.y,
                    });
                }
                WM_RBUTTONDOWN | WM_MBUTTONDOWN => {
                    let _ = tx.send(HookEvent::MouseRightOrMiddleDown {
                        x: ms.pt.x,
                        y: ms.pt.y,
                    });
                }
                _ => {}
            }
        }
    }
    CallNextHookEx(None, ncode, wparam, lparam)
}

unsafe extern "system" fn keyboard_proc(ncode: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if ncode >= 0 {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let is_injected = (kb.flags.0 & 0x10) != 0;
        if !is_injected {
            let msg = wparam.0 as u32;
            let vk = kb.vkCode as u16;
            let is_ctrl = vk == VK_LCONTROL.0 || vk == VK_RCONTROL.0 || vk == VK_CONTROL.0;
            if let Some(tx) = HOOK_TX.get() {
                if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN {
                    if is_ctrl {
                        let _ = tx.send(HookEvent::CtrlDown);
                    } else if vk == VK_ESCAPE.0 {
                        let _ = tx.send(HookEvent::EscapePressed);
                        let _ = tx.send(HookEvent::OtherKeyDown);
                    } else {
                        let _ = tx.send(HookEvent::OtherKeyDown);
                    }
                } else if (msg == WM_KEYUP || msg == WM_SYSKEYUP) && is_ctrl {
                    let _ = tx.send(HookEvent::CtrlUp);
                }
            }
        }
    }
    CallNextHookEx(None, ncode, wparam, lparam)
}

pub fn start_hook_thread(app: AppHandle, config: Arc<RwLock<AppConfig>>) {
    let (tx, rx) = mpsc::channel::<HookEvent>();
    let _ = HOOK_TX.set(tx);

    let app_worker = app.clone();
    let cfg_worker = config.clone();
    thread::spawn(move || {
        let mut down_pos: Option<(i32, i32)> = None;
        let mut down_time: Option<Instant> = None;
        let mut last_up: Option<((i32, i32), Instant)> = None;
        let mut ignore_next_up = false;
        let mut ctrl_down_at: Option<Instant> = None;

        while let Ok(ev) = rx.recv() {
            match ev {
                HookEvent::MouseDown { x, y } => {
                    if point_in_toolbar(&app_worker, x, y) {
                        ignore_next_up = true;
                        down_pos = None;
                    } else {
                        ignore_next_up = false;
                        if *TOOLBAR_VISIBLE.lock() {
                            hide_toolbar(&app_worker);
                        }
                        down_pos = Some((x, y));
                        down_time = Some(Instant::now());
                    }
                }
                HookEvent::MouseRightOrMiddleDown { x, y } => {
                    if !point_in_toolbar(&app_worker, x, y) && *TOOLBAR_VISIBLE.lock() {
                        hide_toolbar(&app_worker);
                    }
                    *PENDING_CTRL_POS.lock() = None;
                }
                HookEvent::MouseUp { x, y } => {
                    if ignore_next_up {
                        ignore_next_up = false;
                        continue;
                    }

                    let mut is_selection_gesture = false;
                    if let (Some((dx, dy)), Some(dt)) = (down_pos.take(), down_time.take()) {
                        let dist = ((((x - dx) as i64).pow(2) + ((y - dy) as i64).pow(2)) as f64).sqrt();
                        if dist >= 8.0 && dt.elapsed() >= Duration::from_millis(55) {
                            is_selection_gesture = true;
                        }
                    }

                    if !is_selection_gesture {
                        if let Some(((lx, ly), lt)) = last_up {
                            let dist = ((((x - lx) as i64).pow(2) + ((y - ly) as i64).pow(2)) as f64).sqrt();
                            if lt.elapsed() <= Duration::from_millis(450) && dist <= 6.0 {
                                is_selection_gesture = true;
                                last_up = None;
                            } else {
                                last_up = Some(((x, y), Instant::now()));
                            }
                        } else {
                            last_up = Some(((x, y), Instant::now()));
                        }
                    } else {
                        last_up = None;
                    }

                    if !is_selection_gesture {
                        continue;
                    }

                    let (enabled, mode, delay_ms) = {
                        let cfg = cfg_worker.read();
                        (
                            cfg.selection.enabled,
                            cfg.selection.trigger_mode.clone(),
                            cfg.selection.ctrl_long_press_ms.clamp(250, 2000),
                        )
                    };
                    if !enabled {
                        continue;
                    }

                    match mode.as_str() {
                        "selected" => {
                            let app_t = app_worker.clone();
                            let cfg_t = cfg_worker.clone();
                            thread::spawn(move || {
                                try_capture_and_show(&app_t, &cfg_t, x, y, false);
                            });
                        }
                        "ctrlkey" => {
                            let already_long_held = CTRL_IS_DOWN.load(Ordering::SeqCst)
                                && !CTRL_COMBO_USED.load(Ordering::SeqCst)
                                && ctrl_down_at
                                    .map(|t| t.elapsed() >= Duration::from_millis(delay_ms as u64))
                                    .unwrap_or(false);
                            if already_long_held {
                                *PENDING_CTRL_POS.lock() = None;
                                let app_t = app_worker.clone();
                                let cfg_t = cfg_worker.clone();
                                thread::spawn(move || {
                                    try_capture_and_show(&app_t, &cfg_t, x, y, false);
                                });
                            } else {
                                *PENDING_CTRL_POS.lock() = Some(((x, y), Instant::now()));
                            }
                        }
                        _ => {}
                    }
                }
                HookEvent::CtrlDown => {
                    // Ignore OS auto-repeat events while Ctrl is already held down
                    if CTRL_IS_DOWN.load(Ordering::SeqCst) {
                        continue;
                    }
                    CTRL_IS_DOWN.store(true, Ordering::SeqCst);
                    CTRL_COMBO_USED.store(false, Ordering::SeqCst);
                    ctrl_down_at = Some(Instant::now());
                    let gen = CTRL_HOLD_GEN.fetch_add(1, Ordering::SeqCst) + 1;

                    let (enabled, mode, delay_ms) = {
                        let cfg = cfg_worker.read();
                        (
                            cfg.selection.enabled,
                            cfg.selection.trigger_mode.clone(),
                            cfg.selection.ctrl_long_press_ms.clamp(250, 2000),
                        )
                    };
                    if !enabled || mode != "ctrlkey" {
                        continue;
                    }

                    let app_t = app_worker.clone();
                    let cfg_t = cfg_worker.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(delay_ms as u64));
                        if CTRL_HOLD_GEN.load(Ordering::SeqCst) != gen
                            || !CTRL_IS_DOWN.load(Ordering::SeqCst)
                            || CTRL_COMBO_USED.load(Ordering::SeqCst)
                        {
                            return;
                        }
                        let pending = PENDING_CTRL_POS.lock().take();
                        let (tx, ty) = match pending {
                            Some(((px, py), when)) if when.elapsed() <= Duration::from_secs(6) => {
                                (px, py)
                            }
                            _ => {
                                let mut pt = POINT { x: 400, y: 300 };
                                unsafe {
                                    let _ = GetCursorPos(&mut pt);
                                }
                                (pt.x, pt.y)
                            }
                        };
                        try_capture_and_show(&app_t, &cfg_t, tx, ty, false);
                    });
                }
                HookEvent::CtrlUp => {
                    CTRL_IS_DOWN.store(false, Ordering::SeqCst);
                    ctrl_down_at = None;
                    CTRL_HOLD_GEN.fetch_add(1, Ordering::SeqCst);
                }
                HookEvent::OtherKeyDown => {
                    if CTRL_IS_DOWN.load(Ordering::SeqCst) {
                        CTRL_COMBO_USED.store(true, Ordering::SeqCst);
                        CTRL_HOLD_GEN.fetch_add(1, Ordering::SeqCst);
                    }
                }
                HookEvent::EscapePressed => {
                    if *TOOLBAR_VISIBLE.lock() {
                        hide_toolbar(&app_worker);
                    }
                }
            }
        }
    });

    // Dedicated thread for Win32 Low-Level Hooks message loop
    thread::spawn(move || unsafe {
        let mouse_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), None, 0);
        let kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), None, 0);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if let Ok(h) = mouse_hook {
            let _ = UnhookWindowsHookEx(h);
        }
        if let Ok(h) = kb_hook {
            let _ = UnhookWindowsHookEx(h);
        }
    });
}

pub fn trigger_capture_at_cursor(app: AppHandle, config: Arc<RwLock<AppConfig>>) {
    thread::spawn(move || {
        let mut pt = POINT { x: 400, y: 300 };
        unsafe {
            let _ = GetCursorPos(&mut pt);
        }
        try_capture_and_show(&app, &config, pt.x, pt.y, true);
    });
}

fn foreground_process_info() -> Option<(u32, String)> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = vec![0u16; MAX_PATH as usize];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(handle);
        if ok.is_err() {
            return Some((pid, String::new()));
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        let exe = std::path::Path::new(&full)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        Some((pid, exe))
    }
}

fn is_program_allowed(config: &AppConfig, exe_name: &str) -> bool {
    let mode = config.selection.filter_mode.as_str();
    let lower = exe_name.to_lowercase();
    match mode {
        "blacklist" => !config
            .selection
            .filter_list
            .iter()
            .any(|item| item.trim().to_lowercase() == lower),
        "whitelist" => config
            .selection
            .filter_list
            .iter()
            .any(|item| item.trim().to_lowercase() == lower),
        _ => true,
    }
}

fn send_ctrl_c() {
    let ctrl_already_down = unsafe { GetAsyncKeyState(VK_CONTROL.0 as i32) < 0 };
    let key_event = |vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };

    let inputs: Vec<INPUT> = if ctrl_already_down {
        vec![
            key_event(VK_C, KEYBD_EVENT_FLAGS(0)),
            key_event(VK_C, KEYEVENTF_KEYUP),
        ]
    } else {
        vec![
            key_event(VK_LCONTROL, KEYBD_EVENT_FLAGS(0)),
            key_event(VK_C, KEYBD_EVENT_FLAGS(0)),
            key_event(VK_C, KEYEVENTF_KEYUP),
            key_event(VK_LCONTROL, KEYEVENTF_KEYUP),
        ]
    };

    unsafe {
        let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
    }
}

enum ClipboardBackup {
    Text(String),
    Image {
        width: usize,
        height: usize,
        bytes: Vec<u8>,
    },
}

struct CaptureGuard;
impl Drop for CaptureGuard {
    fn drop(&mut self) {
        CAPTURING.store(false, Ordering::SeqCst);
    }
}

fn try_capture_and_show(
    app: &AppHandle,
    config: &Arc<RwLock<AppConfig>>,
    cursor_x: i32,
    cursor_y: i32,
    allow_own_window: bool,
) {
    if CAPTURING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let _capture_guard = CaptureGuard;

    let (pid, exe_name) = foreground_process_info().unwrap_or((0, String::new()));
    if !allow_own_window && pid == std::process::id() {
        return;
    }

    {
        let cfg = config.read();
        if !cfg.selection.enabled {
            return;
        }
        if !allow_own_window && !is_program_allowed(&cfg, &exe_name) {
            return;
        }
    }

    let previous_clipboard = Clipboard::new().ok().and_then(|mut c| {
        if let Ok(text) = c.get_text() {
            Some(ClipboardBackup::Text(text))
        } else if let Ok(img) = c.get_image() {
            Some(ClipboardBackup::Image {
                width: img.width,
                height: img.height,
                bytes: img.bytes.into_owned(),
            })
        } else {
            None
        }
    });
    let seq_before = unsafe { GetClipboardSequenceNumber() };

    thread::sleep(Duration::from_millis(20));
    send_ctrl_c();

    let mut seq_changed = false;
    for _ in 0..12 {
        thread::sleep(Duration::from_millis(15));
        if unsafe { GetClipboardSequenceNumber() } != seq_before {
            seq_changed = true;
            break;
        }
    }

    if !seq_changed {
        return;
    }

    let captured = Clipboard::new()
        .ok()
        .and_then(|mut c| c.get_text().ok())
        .unwrap_or_default();

    // Restore original clipboard (text or screenshot image) so selection stays non-destructive
    if let Some(prev) = previous_clipboard {
        thread::sleep(Duration::from_millis(25));
        if let Ok(mut c) = Clipboard::new() {
            match prev {
                ClipboardBackup::Text(t) => {
                    let _ = c.set_text(t);
                }
                ClipboardBackup::Image {
                    width,
                    height,
                    bytes,
                } => {
                    let _ = c.set_image(ImageData {
                        width,
                        height,
                        bytes: Cow::Owned(bytes),
                    });
                }
            }
        }
    }

    let trimmed = captured.trim();
    if trimmed.is_empty() || trimmed.len() > 50_000 {
        return;
    }

    let payload = ToolbarShowPayload {
        text: captured,
        program_name: exe_name,
        x: cursor_x,
        y: cursor_y,
    };
    show_toolbar_at(app, payload, cursor_x, cursor_y);
}
