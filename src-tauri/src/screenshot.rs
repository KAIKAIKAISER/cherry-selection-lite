use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::{ExtendedColorType, ImageEncoder, ImageFormat, RgbaImage};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

pub struct CapturedMonitor {
    pub capture_id: u64,
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub width: u32,
    pub height: u32,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub rgba: Vec<u8>,
    pub windows: Vec<WindowRect>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotPreviewPayload {
    pub capture_id: u64,
    pub width: u32,
    pub height: u32,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub windows: Vec<WindowRect>,
}

pub fn encode_rgba_png(rgba: &[u8], width: u32, height: u32, fast: bool) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let comp = if fast {
        CompressionType::Fast
    } else {
        CompressionType::Default
    };
    let filter = if fast {
        PngFilter::NoFilter
    } else {
        PngFilter::Adaptive
    };
    let encoder = PngEncoder::new_with_quality(&mut out, comp, filter);
    encoder
        .write_image(rgba, width, height, ExtendedColorType::Rgba8)
        .map_err(|e| format!("PNG encode failed: {e}"))?;
    Ok(out)
}

#[cfg(windows)]
fn intersect_to_capture_rect(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    cap_x: i32,
    cap_y: i32,
    cap_w: u32,
    cap_h: u32,
) -> Option<WindowRect> {
    let cap_right = cap_x + cap_w as i32;
    let cap_bottom = cap_y + cap_h as i32;
    let il = left.max(cap_x);
    let it = top.max(cap_y);
    let ir = right.min(cap_right);
    let ib = bottom.min(cap_bottom);
    if ir <= il || ib <= it {
        return None;
    }
    let w = (ir - il) as u32;
    let h = (ib - it) as u32;
    if w < 24 || h < 24 {
        return None;
    }
    Some(WindowRect {
        x: (il - cap_x) as u32,
        y: (it - cap_y) as u32,
        width: w,
        height: h,
    })
}

#[cfg(windows)]
fn near_same_rect(a: &WindowRect, b: &WindowRect, tol: u32) -> bool {
    let ar = a.x + a.width;
    let ab = a.y + a.height;
    let br = b.x + b.width;
    let bb = b.y + b.height;
    a.x.abs_diff(b.x) <= tol
        && a.y.abs_diff(b.y) <= tol
        && ar.abs_diff(br) <= tol
        && ab.abs_diff(bb) <= tol
}

#[cfg(windows)]
struct EnumCtx {
    cap_x: i32,
    cap_y: i32,
    cap_w: u32,
    cap_h: u32,
    own_pid: u32,
    top_level_count: usize,
    rects: Vec<WindowRect>,
}

#[cfg(windows)]
struct ChildEnumCtx {
    cap_x: i32,
    cap_y: i32,
    cap_w: u32,
    cap_h: u32,
    parent_rect: WindowRect,
    children: Vec<WindowRect>,
}

#[cfg(windows)]
unsafe extern "system" fn enum_child_windows_proc(
    child: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::BOOL {
    use windows::Win32::Foundation::{BOOL, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsWindowVisible};

    let child_ctx = &mut *(lparam.0 as *mut ChildEnumCtx);
    if child_ctx.children.len() >= 40 {
        return BOOL(0);
    }

    if !IsWindowVisible(child).as_bool() {
        return BOOL(1);
    }

    let mut r = RECT::default();
    if GetWindowRect(child, &mut r).is_err() {
        return BOOL(1);
    }

    let Some(cr) = intersect_to_capture_rect(
        r.left,
        r.top,
        r.right,
        r.bottom,
        child_ctx.cap_x,
        child_ctx.cap_y,
        child_ctx.cap_w,
        child_ctx.cap_h,
    ) else {
        return BOOL(1);
    };

    // Clip child rect to parent's capture bounds so children cannot escape the parent frame
    let pl = child_ctx.parent_rect.x;
    let pt = child_ctx.parent_rect.y;
    let pr = pl + child_ctx.parent_rect.width;
    let pb = pt + child_ctx.parent_rect.height;

    let il = cr.x.max(pl);
    let it = cr.y.max(pt);
    let ir = (cr.x + cr.width).min(pr);
    let ib = (cr.y + cr.height).min(pb);
    if ir <= il || ib <= it {
        return BOOL(1);
    }

    let w = ir - il;
    let h = ib - it;
    if w < 24 || h < 24 {
        return BOOL(1);
    }

    let wr = WindowRect {
        x: il,
        y: it,
        width: w,
        height: h,
    };

    if near_same_rect(&wr, &child_ctx.parent_rect, 3) {
        return BOOL(1);
    }
    if child_ctx
        .children
        .iter()
        .any(|existing| near_same_rect(&wr, existing, 3))
    {
        return BOOL(1);
    }

    child_ctx.children.push(wr);
    BOOL(1)
}

#[cfg(windows)]
unsafe extern "system" fn enum_windows_proc(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::BOOL {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::{BOOL, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };

    let ctx = &mut *(lparam.0 as *mut EnumCtx);
    if ctx.top_level_count >= 32 || ctx.rects.len() >= 260 {
        return BOOL(0);
    }

    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == ctx.own_pid {
        return BOOL(1);
    }

    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if (ex_style & WS_EX_TOOLWINDOW.0) != 0 {
        return BOOL(1);
    }

    let mut cloaked: u32 = 0;
    if DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut u32 as *mut c_void,
        size_of::<u32>() as u32,
    )
    .is_ok()
        && cloaked != 0
    {
        return BOOL(1);
    }

    let mut class_buf = [0u16; 128];
    let len = GetClassNameW(hwnd, &mut class_buf);
    if len > 0 {
        let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
        if class_name == "Progman" || class_name == "WorkerW" {
            return BOOL(1);
        }
    }

    let mut rect = RECT::default();
    let got_rect = DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        &mut rect as *mut RECT as *mut c_void,
        size_of::<RECT>() as u32,
    )
    .is_ok()
        || GetWindowRect(hwnd, &mut rect).is_ok();

    if !got_rect {
        return BOOL(1);
    }

    if let Some(parent_rect) = intersect_to_capture_rect(
        rect.left,
        rect.top,
        rect.right,
        rect.bottom,
        ctx.cap_x,
        ctx.cap_y,
        ctx.cap_w,
        ctx.cap_h,
    ) {
        ctx.top_level_count += 1;

        let mut child_ctx = ChildEnumCtx {
            cap_x: ctx.cap_x,
            cap_y: ctx.cap_y,
            cap_w: ctx.cap_w,
            cap_h: ctx.cap_h,
            parent_rect: parent_rect.clone(),
            children: Vec::new(),
        };
        let child_ptr = &mut child_ctx as *mut ChildEnumCtx as isize;
        let _ = EnumChildWindows(hwnd, Some(enum_child_windows_proc), LPARAM(child_ptr));

        // Sort children by area ascending so inner panes hit before outer containers
        child_ctx
            .children
            .sort_by_key(|r| (r.width as u64) * (r.height as u64));

        let remaining_for_children = 260usize.saturating_sub(ctx.rects.len()).saturating_sub(1);
        ctx.rects
            .extend(child_ctx.children.into_iter().take(remaining_for_children));

        if ctx.rects.len() < 260 {
            ctx.rects.push(parent_rect);
        }
    }

    BOOL(1)
}

#[cfg(windows)]
unsafe extern "system" fn enum_monitors_proc(
    _hmon: windows::Win32::Graphics::Gdi::HMONITOR,
    _hdc: windows::Win32::Graphics::Gdi::HDC,
    lprect: *mut windows::Win32::Foundation::RECT,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::BOOL {
    use windows::Win32::Foundation::BOOL;

    if !lprect.is_null() {
        let ctx = &mut *(lparam.0 as *mut EnumCtx);
        let r = *lprect;
        if let Some(wr) = intersect_to_capture_rect(
            r.left,
            r.top,
            r.right,
            r.bottom,
            ctx.cap_x,
            ctx.cap_y,
            ctx.cap_w,
            ctx.cap_h,
        ) {
            ctx.rects.push(wr);
        }
    }

    BOOL(1)
}

#[cfg(windows)]
fn collect_window_rects(cap_x: i32, cap_y: i32, cap_w: u32, cap_h: u32) -> Vec<WindowRect> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::Graphics::Gdi::EnumDisplayMonitors;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    let mut ctx = EnumCtx {
        cap_x,
        cap_y,
        cap_w,
        cap_h,
        own_pid: std::process::id(),
        top_level_count: 0,
        rects: Vec::new(),
    };

    unsafe {
        let ptr = &mut ctx as *mut EnumCtx as isize;
        let _ = EnumWindows(Some(enum_windows_proc), LPARAM(ptr));
        let _ = EnumDisplayMonitors(None, None, Some(enum_monitors_proc), LPARAM(ptr));
    }

    ctx.rects
}

#[cfg(windows)]
pub fn capture_active_monitor(capture_id: u64) -> Result<CapturedMonitor, String> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, DIB_RGB_COLORS, HGDIOBJ, MONITORINFO, MONITOR_DEFAULTTONEAREST, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    unsafe {
        let mut cursor = POINT { x: 0, y: 0 };
        let _ = GetCursorPos(&mut cursor);

        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vcx = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vcy = GetSystemMetrics(SM_CYVIRTUALSCREEN);

        let (mon_x, mon_y, width_i32, height_i32) = if vcx > 0 && vcy > 0 {
            (vx, vy, vcx, vcy)
        } else {
            let hmon = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
                return Err("Failed to query active monitor info".to_string());
            }

            (
                mi.rcMonitor.left,
                mi.rcMonitor.top,
                (mi.rcMonitor.right - mi.rcMonitor.left).max(1),
                (mi.rcMonitor.bottom - mi.rcMonitor.top).max(1),
            )
        };

        let width = width_i32 as u32;
        let height = height_i32 as u32;
        let cursor_x = (cursor.x - mon_x).clamp(0, width_i32.saturating_sub(1));
        let cursor_y = (cursor.y - mon_y).clamp(0, height_i32.saturating_sub(1));

        // Enumerate visible windows in Z-order before opening the overlay window
        let windows = collect_window_rects(mon_x, mon_y, width, height);

        let hdc_screen = GetDC(None);
        if hdc_screen.is_invalid() {
            return Err("Failed to acquire screen DC".to_string());
        }

        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_invalid() {
            let _ = ReleaseDC(None, hdc_screen);
            return Err("Failed to create memory DC".to_string());
        }

        let hbm = CreateCompatibleBitmap(hdc_screen, width_i32, height_i32);
        if hbm.is_invalid() {
            let _ = DeleteDC(hdc_mem);
            let _ = ReleaseDC(None, hdc_screen);
            return Err("Failed to create screen bitmap".to_string());
        }

        let old_obj = SelectObject(hdc_mem, HGDIOBJ(hbm.0));
        // Use plain SRCCOPY (no CAPTUREBLT) to avoid DWM cursor/screen blink during capture
        let blt_res = BitBlt(
            hdc_mem,
            0,
            0,
            width_i32,
            height_i32,
            hdc_screen,
            mon_x,
            mon_y,
            SRCCOPY,
        );

        let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width_i32,
                biHeight: -height_i32, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: 0, // BI_RGB
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [Default::default()],
        };

        let lines = if blt_res.is_ok() {
            GetDIBits(
                hdc_mem,
                hbm,
                0,
                height,
                Some(rgba.as_mut_ptr() as *mut c_void),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        let _ = SelectObject(hdc_mem, old_obj);
        let _ = DeleteObject(HGDIOBJ(hbm.0));
        let _ = DeleteDC(hdc_mem);
        let _ = ReleaseDC(None, hdc_screen);

        if blt_res.is_err() || lines == 0 {
            return Err("Failed to capture screen pixels".to_string());
        }

        // Convert BGRA -> RGBA with opaque alpha
        for px in rgba.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        // Skip full-screen PNG/base64 encoding; raw RGBA is transferred directly via Tauri binary Response
        Ok(CapturedMonitor {
            capture_id,
            monitor_x: mon_x,
            monitor_y: mon_y,
            width,
            height,
            cursor_x,
            cursor_y,
            rgba,
            windows,
        })
    }
}

#[cfg(not(windows))]
pub fn capture_active_monitor(_capture_id: u64) -> Result<CapturedMonitor, String> {
    Err("Screenshot capture is only supported on Windows".to_string())
}

pub fn crop_rgba_region(
    captured: &CapturedMonitor,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    if captured.width == 0 || captured.height == 0 {
        return Err("Empty capture buffer".to_string());
    }
    let sx = x.min(captured.width.saturating_sub(1));
    let sy = y.min(captured.height.saturating_sub(1));
    let cw = w.min(captured.width - sx);
    let ch = h.min(captured.height - sy);
    if cw < 4 || ch < 4 {
        return Err("Selected region is too small".to_string());
    }

    let stride = (captured.width as usize) * 4;
    let mut out = vec![0u8; (cw as usize) * (ch as usize) * 4];
    for row in 0..(ch as usize) {
        let src_start = ((sy as usize) + row) * stride + (sx as usize) * 4;
        let dst_start = row * (cw as usize) * 4;
        let row_bytes = (cw as usize) * 4;
        out[dst_start..dst_start + row_bytes]
            .copy_from_slice(&captured.rgba[src_start..src_start + row_bytes]);
    }
    Ok((out, cw, ch))
}

pub fn crop_to_png_bytes(
    captured: &CapturedMonitor,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, String> {
    let (rgba, cw, ch) = crop_rgba_region(captured, x, y, w, h)?;
    encode_rgba_png(&rgba, cw, ch, false)
}

pub fn crop_to_png_base64(
    captured: &CapturedMonitor,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<String, String> {
    let (rgba, cw, ch) = crop_rgba_region(captured, x, y, w, h)?;
    let img = RgbaImage::from_raw(cw, ch, rgba)
        .ok_or_else(|| "Failed to build cropped image buffer".to_string())?;

    let max_dim = 2048u32;
    let final_img = if cw > max_dim || ch > max_dim {
        let scale = (max_dim as f64) / (cw.max(ch) as f64);
        let nw = ((cw as f64 * scale).round() as u32).max(1);
        let nh = ((ch as f64 * scale).round() as u32).max(1);
        image::imageops::resize(&img, nw, nh, image::imageops::FilterType::Triangle)
    } else {
        img
    };

    let png = encode_rgba_png(
        final_img.as_raw(),
        final_img.width(),
        final_img.height(),
        false,
    )?;
    Ok(BASE64.encode(&png))
}

pub fn decode_png_base64_to_rgba(b64: &str) -> Result<(Vec<u8>, u32, u32), String> {
    let raw = BASE64
        .decode(b64.trim())
        .map_err(|e| format!("Invalid annotated PNG base64: {e}"))?;
    let dyn_img = image::load_from_memory_with_format(&raw, ImageFormat::Png)
        .map_err(|e| format!("Invalid annotated PNG image: {e}"))?;
    let rgba_img = dyn_img.to_rgba8();
    let (w, h) = rgba_img.dimensions();
    Ok((rgba_img.into_raw(), w, h))
}

pub fn encode_rgba_for_vision(rgba: &[u8], cw: u32, ch: u32) -> Result<String, String> {
    let img = RgbaImage::from_raw(cw, ch, rgba.to_vec())
        .ok_or_else(|| "Failed to build vision image buffer".to_string())?;
    let max_w = 2048u32;
    let max_h = 4096u32;
    let scale_w = if cw > max_w {
        max_w as f64 / cw as f64
    } else {
        1.0
    };
    let scale_h = if ch > max_h {
        max_h as f64 / ch as f64
    } else {
        1.0
    };
    let scale = scale_w.min(scale_h);
    let final_img = if scale < 1.0 {
        let nw = ((cw as f64 * scale).round() as u32).max(1);
        let nh = ((ch as f64 * scale).round() as u32).max(1);
        image::imageops::resize(&img, nw, nh, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let png = encode_rgba_png(
        final_img.as_raw(),
        final_img.width(),
        final_img.height(),
        false,
    )?;
    Ok(BASE64.encode(&png))
}

pub fn normalize_png_base64_for_vision(b64: &str) -> Result<String, String> {
    let trimmed = b64.trim();
    let raw = BASE64
        .decode(trimmed)
        .map_err(|e| format!("Invalid annotated PNG base64: {e}"))?;
    let dyn_img = image::load_from_memory_with_format(&raw, ImageFormat::Png)
        .map_err(|e| format!("Invalid annotated PNG image: {e}"))?;
    let rgba_img = dyn_img.to_rgba8();
    let (cw, ch) = rgba_img.dimensions();
    let max_w = 2048u32;
    let max_h = 4096u32;
    if cw > max_w || ch > max_h {
        encode_rgba_for_vision(rgba_img.as_raw(), cw, ch)
    } else {
        Ok(trimmed.to_string())
    }
}

pub fn png_bytes_to_jpeg(png_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let dyn_img = image::load_from_memory_with_format(png_bytes, ImageFormat::Png)
        .map_err(|e| format!("Failed to decode PNG for JPEG export: {e}"))?;
    let rgb = dyn_img.to_rgb8();
    let mut out = Vec::new();
    let encoder = JpegEncoder::new_with_quality(&mut out, 92);
    encoder
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), ExtendedColorType::Rgb8)
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(out)
}
