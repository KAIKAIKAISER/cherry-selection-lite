use crate::screenshot::encode_rgba_png;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::RgbaImage;
use serde::Serialize;

pub const MAX_LONGSHOT_HEIGHT: usize = 16_000;

#[derive(Debug, Clone)]
pub struct LongshotRegion {
    pub abs_x: i32,
    pub abs_y: i32,
    pub width: u32,
    pub height: u32,
}

pub struct LongshotSession {
    pub region: LongshotRegion,
    pub stitched_body: Vec<u8>,
    pub current_footer: Vec<u8>,
    pub committed_bottom_in_prev: usize,
    pub prev_frame: Vec<u8>,
    pub frame_count: u32,
    pub auto_scrolling: bool,
    pub reached_bottom: bool,
    pub unchanged_streak: u32,
    pub active_probe_idx: usize,
    pub probe_failures: u32,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LongshotProgressEvent {
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    pub auto_scrolling: bool,
    pub reached_bottom: bool,
    pub preview_data_url: String,
}

pub enum StitchOutcome {
    Stitched,
    Unchanged,
    InnerScrollBlocked,
    NoOverlap,
    MaxHeightReached,
}

impl LongshotSession {
    pub fn new(region: LongshotRegion, initial_frame: Vec<u8>) -> Self {
        let h = region.height as usize;
        Self {
            region,
            stitched_body: initial_frame.clone(),
            current_footer: Vec::new(),
            committed_bottom_in_prev: h,
            prev_frame: initial_frame,
            frame_count: 1,
            auto_scrolling: true,
            reached_bottom: false,
            unchanged_streak: 0,
            active_probe_idx: 0,
            probe_failures: 0,
            active: true,
        }
    }

    pub fn total_height(&self) -> u32 {
        let stride = (self.region.width as usize) * 4;
        if stride == 0 {
            return 0;
        }
        ((self.stitched_body.len() + self.current_footer.len()) / stride) as u32
    }

    pub fn compose_full_rgba(&self) -> (Vec<u8>, u32, u32) {
        let mut out = Vec::with_capacity(self.stitched_body.len() + self.current_footer.len());
        out.extend_from_slice(&self.stitched_body);
        out.extend_from_slice(&self.current_footer);
        let h = self.total_height();
        (out, self.region.width, h)
    }

    pub fn build_progress_event(&self) -> LongshotProgressEvent {
        let (full_rgba, w, h) = self.compose_full_rgba();
        let preview_data_url = build_preview_data_url(&full_rgba, w, h);
        LongshotProgressEvent {
            width: w,
            height: h,
            frame_count: self.frame_count,
            auto_scrolling: self.auto_scrolling,
            reached_bottom: self.reached_bottom,
            preview_data_url,
        }
    }
}

fn build_preview_data_url(rgba: &[u8], w: u32, h: u32) -> String {
    if w == 0 || h == 0 {
        return String::new();
    }
    let Some(img) = RgbaImage::from_raw(w, h, rgba.to_vec()) else {
        return String::new();
    };
    let target_w = w.min(260);
    let mut target_h = ((h as f64) * (target_w as f64 / w as f64)).round() as u32;
    target_h = target_h.clamp(1, 1600);
    let scaled_w = if target_h == 1600 && h > 0 {
        ((w as f64) * (target_h as f64 / h as f64)).round().max(1.0) as u32
    } else {
        target_w
    };
    let preview = if scaled_w != w || target_h != h {
        image::imageops::resize(&img, scaled_w, target_h, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    match encode_rgba_png(preview.as_raw(), preview.width(), preview.height(), true) {
        Ok(png) => format!("data:image/png;base64,{}", BASE64.encode(&png)),
        Err(_) => String::new(),
    }
}

fn sampled_columns(w: usize) -> Vec<usize> {
    let left = (w as f64 * 0.06) as usize;
    let right = w.saturating_sub((w as f64 * 0.08) as usize).max(left + 1);
    let span = right - left;
    let target = 64usize;
    let step = (span / target).max(1);
    (left..right).step_by(step).collect()
}

fn row_mae(a: &[u8], b: &[u8], stride: usize, row_a: usize, row_b: usize, cols: &[usize]) -> f32 {
    if cols.is_empty() {
        return 0.0;
    }
    let base_a = row_a * stride;
    let base_b = row_b * stride;
    let mut sum = 0u64;
    for &c in cols {
        let ia = base_a + c * 4;
        let ib = base_b + c * 4;
        sum += (a[ia] as i32 - b[ib] as i32).unsigned_abs() as u64;
        sum += (a[ia + 1] as i32 - b[ib + 1] as i32).unsigned_abs() as u64;
        sum += (a[ia + 2] as i32 - b[ib + 2] as i32).unsigned_abs() as u64;
    }
    (sum as f32) / ((cols.len() * 3) as f32)
}

fn strip_variance(frame: &[u8], stride: usize, y_start: usize, y_end: usize, cols: &[usize]) -> f32 {
    if cols.is_empty() || y_end <= y_start {
        return 0.0;
    }
    let step_y = ((y_end - y_start) / 8).max(1);
    let mut mean = 0f32;
    let mut count = 0usize;
    for y in (y_start..y_end).step_by(step_y) {
        let base = y * stride;
        for &c in cols {
            let i = base + c * 4;
            mean += (frame[i] as f32 + frame[i + 1] as f32 + frame[i + 2] as f32) / 3.0;
            count += 1;
        }
    }
    if count == 0 {
        return 0.0;
    }
    mean /= count as f32;

    let mut diff_sum = 0f32;
    for y in (y_start..y_end).step_by(step_y) {
        let base = y * stride;
        for &c in cols {
            let i = base + c * 4;
            let lum = (frame[i] as f32 + frame[i + 1] as f32 + frame[i + 2] as f32) / 3.0;
            diff_sum += (lum - mean).abs();
        }
    }
    diff_sum / (count as f32)
}

fn strip_mae(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    prev_start: usize,
    curr_start: usize,
    strip_h: usize,
    cols: &[usize],
) -> f32 {
    let row_step = if strip_h > 36 { 2 } else { 1 };
    let mut sum = 0f32;
    let mut rows = 0usize;
    for r in (0..strip_h).step_by(row_step) {
        sum += row_mae(prev, curr, stride, prev_start + r, curr_start + r, cols);
        rows += 1;
    }
    if rows == 0 {
        return 255.0;
    }
    sum / (rows as f32)
}

/// Generates 7 well-distributed probe points inside the capture region so auto-scroll
/// escapes nested scrollable containers (code blocks, tables, cards, iframes) while
/// staying safely inside right-side OS scrollbars.
pub fn scroll_probe_points(region: &LongshotRegion) -> [(i32, i32); 7] {
    let w = region.width as i32;
    let h = region.height as i32;
    let min_x = region.abs_x + 2;
    let max_x = (region.abs_x + w - 2).max(min_x);
    let min_y = region.abs_y + 2;
    let max_y = (region.abs_y + h - 2).max(min_y);

    let clamp_pt = |x: i32, y: i32| (x.clamp(min_x, max_x), y.clamp(min_y, max_y));

    let cx = region.abs_x + w / 2;
    let cy = region.abs_y + h / 2;
    let left_m = region.abs_x + (w as f32 * 0.08).clamp(12.0, 48.0) as i32;
    let right_m = region.abs_x + w - (w as f32 * 0.08).clamp(26.0, 56.0) as i32;
    let top_m = region.abs_y + (h as f32 * 0.14).clamp(16.0, 80.0) as i32;
    let bot_m = region.abs_y + h - (h as f32 * 0.14).clamp(16.0, 80.0) as i32;
    let tl_x = region.abs_x + (w as f32 * 0.10).clamp(12.0, 56.0) as i32;
    let tl_y = region.abs_y + (h as f32 * 0.16).clamp(16.0, 80.0) as i32;
    let br_x = region.abs_x + w - (w as f32 * 0.10).clamp(26.0, 64.0) as i32;
    let br_y = region.abs_y + h - (h as f32 * 0.16).clamp(16.0, 80.0) as i32;

    [
        clamp_pt(cx, cy),
        clamp_pt(left_m, cy),
        clamp_pt(right_m, cy),
        clamp_pt(cx, top_m),
        clamp_pt(cx, bot_m),
        clamp_pt(tl_x, tl_y),
        clamp_pt(br_x, br_y),
    ]
}

fn find_best_dy(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    scroll_top: usize,
    ref_end: usize,
    strip_h: usize,
    cols: &[usize],
) -> Option<(usize, f32)> {
    if ref_end < scroll_top + strip_h + 4 {
        return None;
    }
    let ref_start = ref_end - strip_h;
    let max_dy = ref_start.saturating_sub(scroll_top);
    if max_dy < 4 {
        return None;
    }

    // Coarse search (step 2)
    let mut best_dy = 4usize;
    let mut best_mae = f32::MAX;
    for dy in (4..=max_dy).step_by(2) {
        let mae = strip_mae(prev, curr, stride, ref_start, ref_start - dy, strip_h, cols);
        if mae < best_mae {
            best_mae = mae;
            best_dy = dy;
        }
    }

    // Fine search around best_dy
    let f_start = best_dy.saturating_sub(2).max(4);
    let f_end = (best_dy + 2).min(max_dy);
    for dy in f_start..=f_end {
        let mae = strip_mae(prev, curr, stride, ref_start, ref_start - dy, strip_h, cols);
        if mae < best_mae {
            best_mae = mae;
            best_dy = dy;
        }
    }

    Some((best_dy, best_mae))
}

pub fn stitch_frame(session: &mut LongshotSession, curr_frame: Vec<u8>) -> StitchOutcome {
    let w = session.region.width as usize;
    let h = session.region.height as usize;
    let stride = w * 4;
    if curr_frame.len() != h * stride || session.prev_frame.len() != h * stride || h < 32 || w < 16 {
        return StitchOutcome::Unchanged;
    }

    let cols = sampled_columns(w);

    // Scan full vertical span to detect unchanged frames AND isolated inner-box scrolls
    let mut changed_rows = 0usize;
    let mut first_changed_y: Option<usize> = None;
    let mut last_changed_y = 0usize;
    for y in (0..h).step_by(2) {
        if row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) >= 2.0 {
            changed_rows += 1;
            if first_changed_y.is_none() {
                first_changed_y = Some(y);
            }
            last_changed_y = y;
        }
    }
    if changed_rows == 0 {
        return StitchOutcome::Unchanged;
    }

    // If changes are strictly confined to a small band sandwiched between static top & bottom
    // outer page regions, an inner scrollable element (e.g. code block/card/table) likely ate the wheel.
    if let Some(fy) = first_changed_y {
        if fy > h / 10
            && last_changed_y < h.saturating_sub(h / 10)
            && (last_changed_y - fy) < (h * 35) / 100
        {
            return StitchOutcome::InnerScrollBlocked;
        }
    }

    // Detect sticky header (widened to handle taller web navbars)
    let max_sticky_top = (h * 2) / 5;
    let mut sticky_top = 0usize;
    for y in 0..max_sticky_top {
        if row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) < 2.5 {
            sticky_top += 1;
        } else {
            break;
        }
    }

    // Detect sticky footer
    let min_sticky_bottom_y = (h * 3) / 5;
    let mut sticky_bottom = 0usize;
    for y in (min_sticky_bottom_y..h).rev() {
        if row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) < 2.5 {
            sticky_bottom += 1;
        } else {
            break;
        }
    }

    if sticky_top + sticky_bottom >= h.saturating_sub(32) {
        return StitchOutcome::Unchanged;
    }

    let scroll_top = (sticky_top + if sticky_top > 0 { 2 } else { 0 }).min(max_sticky_top);
    let scroll_bottom = h
        .saturating_sub(sticky_bottom + if sticky_bottom > 0 { 2 } else { 0 })
        .max(scroll_top + 24);
    let avail = scroll_bottom - scroll_top;
    let strip_h = (avail / 4).clamp(24, 72).min(avail.saturating_sub(6));
    if strip_h < 12 {
        return StitchOutcome::Unchanged;
    }

    // Candidate 1: high-texture strip near the bottom of the scrollable region
    let mut ref_end_1 = scroll_bottom;
    let min_ref_end = scroll_top + strip_h + 12;
    while ref_end_1 > min_ref_end
        && strip_variance(&session.prev_frame, stride, ref_end_1 - strip_h, ref_end_1, &cols) < 4.0
    {
        ref_end_1 = ref_end_1.saturating_sub(strip_h / 2);
    }

    let mut best = find_best_dy(
        &session.prev_frame,
        &curr_frame,
        stride,
        scroll_top,
        ref_end_1,
        strip_h,
        &cols,
    );

    // Candidate 2: lower-middle strip fallback (escapes nested boxes overlapping bottom edge)
    if best.map(|(_, m)| m > 12.0).unwrap_or(true) {
        let ref_end_2 = (scroll_top + (avail * 2) / 3).min(scroll_bottom);
        if let Some(cand) = find_best_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            ref_end_2,
            strip_h,
            &cols,
        ) {
            if best.map(|(_, m)| cand.1 < m).unwrap_or(true) {
                best = Some(cand);
            }
        }
    }

    // Candidate 3: center strip fallback
    if best.map(|(_, m)| m > 12.0).unwrap_or(true) {
        let ref_end_3 = (scroll_top + avail / 2).min(scroll_bottom);
        if let Some(cand) = find_best_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            ref_end_3,
            strip_h,
            &cols,
        ) {
            if best.map(|(_, m)| cand.1 < m).unwrap_or(true) {
                best = Some(cand);
            }
        }
    }

    let Some((best_dy, best_mae)) = best else {
        return StitchOutcome::NoOverlap;
    };

    if best_mae > 18.0 || best_dy < 4 {
        return StitchOutcome::NoOverlap;
    }

    // Check max height limit
    let trim_rows = session.committed_bottom_in_prev.saturating_sub(scroll_bottom);
    let curr_body_rows = (session.stitched_body.len() / stride).saturating_sub(trim_rows);
    let footer_rows = h - scroll_bottom;
    if curr_body_rows + best_dy + footer_rows > MAX_LONGSHOT_HEIGHT {
        return StitchOutcome::MaxHeightReached;
    }

    if trim_rows > 0 {
        let new_len = session
            .stitched_body
            .len()
            .saturating_sub(trim_rows * stride);
        session.stitched_body.truncate(new_len);
    }

    let append_start = (scroll_bottom - best_dy) * stride;
    let append_end = scroll_bottom * stride;
    session
        .stitched_body
        .extend_from_slice(&curr_frame[append_start..append_end]);
    session.current_footer = curr_frame[append_end..h * stride].to_vec();
    session.committed_bottom_in_prev = scroll_bottom;
    session.prev_frame = curr_frame;
    session.frame_count += 1;

    StitchOutcome::Stitched
}

#[cfg(windows)]
pub fn capture_region_rgba(abs_x: i32, abs_y: i32, width: u32, height: u32) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HGDIOBJ,
        SRCCOPY,
    };

    let width_i32 = width.max(1) as i32;
    let height_i32 = height.max(1) as i32;

    unsafe {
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
            return Err("Failed to create region bitmap".to_string());
        }

        let old_obj = SelectObject(hdc_mem, HGDIOBJ(hbm.0));
        let blt_res = BitBlt(
            hdc_mem,
            0,
            0,
            width_i32,
            height_i32,
            hdc_screen,
            abs_x,
            abs_y,
            SRCCOPY,
        );

        let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width_i32,
                biHeight: -height_i32,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: 0,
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
            return Err("Failed to capture region pixels".to_string());
        }

        for px in rgba.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        Ok(rgba)
    }
}

#[cfg(not(windows))]
pub fn capture_region_rgba(
    _abs_x: i32,
    _abs_y: i32,
    _width: u32,
    _height: u32,
) -> Result<Vec<u8>, String> {
    Err("Long screenshot is only supported on Windows".to_string())
}

#[cfg(windows)]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt).is_ok() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

#[cfg(not(windows))]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    None
}

#[cfg(windows)]
pub fn is_left_mouse_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

#[cfg(not(windows))]
pub fn is_left_mouse_down() -> bool {
    false
}

#[cfg(windows)]
pub fn point_in_window(win: &tauri::WebviewWindow, x: i32, y: i32, margin: i32) -> bool {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let Ok(raw) = win.hwnd() else {
        return false;
    };
    let hwnd = HWND((raw.0 as usize) as *mut c_void);
    let mut r = RECT::default();
    unsafe {
        if GetWindowRect(hwnd, &mut r).is_ok() {
            return x >= r.left - margin
                && x <= r.right + margin
                && y >= r.top - margin
                && y <= r.bottom + margin;
        }
    }
    false
}

#[cfg(not(windows))]
pub fn point_in_window(_win: &tauri::WebviewWindow, _x: i32, _y: i32, _margin: i32) -> bool {
    false
}

#[cfg(windows)]
pub fn send_scroll_down_at(
    center_x: i32,
    center_y: i32,
    orig_cursor: Option<(i32, i32)>,
    cursor_in_capture: bool,
) {
    use std::mem::size_of;
    use std::time::Duration;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };
    use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;

    unsafe {
        if !cursor_in_capture {
            let _ = SetCursorPos(center_x, center_y);
        }
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: (-360i32) as u32, // 3 wheel detents down
                    dwFlags: MOUSEEVENTF_WHEEL,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let _ = SendInput(&[input], size_of::<INPUT>() as i32);

        // Immediately restore the user's cursor if we had to temporarily move it into the capture region
        if !cursor_in_capture {
            std::thread::sleep(Duration::from_millis(15));
            if let Some((ox, oy)) = orig_cursor {
                let _ = SetCursorPos(ox, oy);
            }
        }
    }
}

#[cfg(not(windows))]
pub fn send_scroll_down_at(
    _center_x: i32,
    _center_y: i32,
    _orig_cursor: Option<(i32, i32)>,
    _cursor_in_capture: bool,
) {
}
