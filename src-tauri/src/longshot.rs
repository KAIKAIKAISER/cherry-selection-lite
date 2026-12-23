use crate::screenshot::encode_rgba_png;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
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
    pub capturing: bool,
    pub reached_bottom: bool,
    pub max_height_reached: bool,
    pub overlap_warning: bool,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LongshotProgressEvent {
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    pub auto_scrolling: bool,
    pub capturing: bool,
    pub reached_bottom: bool,
    pub max_height_reached: bool,
    pub overlap_warning: bool,
    pub preview_data_url: String,
}

pub enum StitchOutcome {
    Stitched,
    Unchanged,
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
            auto_scrolling: false,
            capturing: true,
            reached_bottom: false,
            max_height_reached: false,
            overlap_warning: false,
            active: true,
        }
    }

    pub fn reset_initial_frame(&mut self, frame: Vec<u8>) {
        let h = self.region.height as usize;
        self.stitched_body = frame.clone();
        self.current_footer.clear();
        self.committed_bottom_in_prev = h;
        self.prev_frame = frame;
        self.frame_count = 1;
        self.auto_scrolling = false;
        self.capturing = true;
        self.reached_bottom = false;
        self.max_height_reached = false;
        self.overlap_warning = false;
    }

    pub fn force_append_frame(&mut self, curr_frame: Vec<u8>) -> StitchOutcome {
        let w = self.region.width as usize;
        let h = self.region.height as usize;
        let stride = w * 4;
        if w == 0 || h == 0 || curr_frame.len() != h * stride {
            return StitchOutcome::Unchanged;
        }

        let flush_rows = self.current_footer.len() / stride;
        let curr_body_rows = self.stitched_body.len() / stride;
        if curr_body_rows + flush_rows + h > MAX_LONGSHOT_HEIGHT {
            return StitchOutcome::MaxHeightReached;
        }

        if !self.current_footer.is_empty() {
            self.stitched_body.extend_from_slice(&self.current_footer);
            self.current_footer.clear();
        }

        self.stitched_body.extend_from_slice(&curr_frame);
        self.committed_bottom_in_prev = h;
        self.prev_frame = curr_frame;
        self.frame_count += 1;
        self.overlap_warning = false;
        self.reached_bottom = false;
        StitchOutcome::Stitched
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
        let w = self.region.width;
        let h = self.total_height();
        let preview_data_url =
            build_preview_data_url_zero_clone(&self.stitched_body, &self.current_footer, w, h);
        LongshotProgressEvent {
            width: w,
            height: h,
            frame_count: self.frame_count,
            auto_scrolling: self.auto_scrolling,
            capturing: self.capturing,
            reached_bottom: self.reached_bottom,
            max_height_reached: self.max_height_reached,
            overlap_warning: self.overlap_warning,
            preview_data_url,
        }
    }
}

fn build_preview_data_url_zero_clone(body: &[u8], footer: &[u8], w: u32, h: u32) -> String {
    if w == 0 || h == 0 {
        return String::new();
    }
    let src_w = w as usize;
    let src_h = h as usize;
    let stride = src_w * 4;
    let body_rows = body.len() / stride;

    let mut dst_w = src_w.min(640);
    let mut dst_h = ((src_h as f64) * (dst_w as f64 / src_w as f64)).round() as usize;
    dst_h = dst_h.clamp(1, 3200);
    if dst_h == 3200 && src_h > 0 {
        dst_w = ((src_w as f64) * (dst_h as f64 / src_h as f64))
            .round()
            .max(1.0) as usize;
    }

    let mut preview = vec![0u8; dst_w * dst_h * 4];
    for dy in 0..dst_h {
        let sy = ((dy as u64 * src_h as u64) / dst_h as u64).min(src_h.saturating_sub(1) as u64)
            as usize;
        let (src_slice, local_y) = if sy < body_rows {
            (body, sy)
        } else {
            (footer, sy - body_rows)
        };
        let src_row_start = local_y * stride;
        if src_row_start + stride > src_slice.len() {
            continue;
        }
        let dst_row_start = dy * dst_w * 4;
        for dx in 0..dst_w {
            let sx = ((dx as u64 * src_w as u64) / dst_w as u64)
                .min(src_w.saturating_sub(1) as u64) as usize;
            let si = src_row_start + sx * 4;
            let di = dst_row_start + dx * 4;
            preview[di] = src_slice[si];
            preview[di + 1] = src_slice[si + 1];
            preview[di + 2] = src_slice[si + 2];
            preview[di + 3] = 255;
        }
    }

    match encode_rgba_png(&preview, dst_w as u32, dst_h as u32, true) {
        Ok(png) => format!("data:image/png;base64,{}", BASE64.encode(&png)),
        Err(_) => String::new(),
    }
}

/// Fast coarse difference across 24x32 grid to check whether smooth-scroll animations have settled.
pub fn frame_quick_mae(a: &[u8], b: &[u8], width: u32, height: u32) -> f32 {
    let w = width as usize;
    let h = height as usize;
    let stride = w * 4;
    if w == 0 || h == 0 || a.len() != h * stride || b.len() != h * stride {
        return 255.0;
    }

    let left = ((w as f64) * 0.04) as usize;
    let right = w.saturating_sub(20).max(left + 1);
    let col_step = ((right - left) / 32).max(1);
    let row_step = (h / 24).max(1);

    let mut sum = 0u64;
    let mut samples = 0u64;
    for y in (0..h).step_by(row_step) {
        let row_base = y * stride;
        for x in (left..right).step_by(col_step) {
            let i = row_base + x * 4;
            let d = (a[i] as i32 - b[i] as i32).unsigned_abs()
                + (a[i + 1] as i32 - b[i + 1] as i32).unsigned_abs()
                + (a[i + 2] as i32 - b[i + 2] as i32).unsigned_abs();
            sum += d as u64;
            samples += 3;
        }
    }

    if samples == 0 {
        0.0
    } else {
        (sum as f32) / (samples as f32)
    }
}

fn sampled_columns(w: usize) -> Vec<usize> {
    let left = ((w as f64) * 0.02) as usize;
    let right = w.saturating_sub(20).max(left + 1);
    let span = right - left;
    let step = (span / 128).max(1);
    (left..right).step_by(step).take(128).collect()
}

fn full_row_mae(
    a: &[u8],
    b: &[u8],
    stride: usize,
    row_a: usize,
    row_b: usize,
    cols: &[usize],
) -> (f32, usize) {
    if cols.is_empty() {
        return (0.0, 0);
    }
    let base_a = row_a * stride;
    let base_b = row_b * stride;
    let mut sum = 0u64;
    let mut changed_cols = 0usize;
    for &c in cols {
        let ia = base_a + c * 4;
        let ib = base_b + c * 4;
        let d = (a[ia] as i32 - b[ib] as i32).unsigned_abs()
            + (a[ia + 1] as i32 - b[ib + 1] as i32).unsigned_abs()
            + (a[ia + 2] as i32 - b[ib + 2] as i32).unsigned_abs();
        sum += d as u64;
        if d >= 18 {
            changed_cols += 1;
        }
    }
    ((sum as f32) / ((cols.len() * 3) as f32), changed_cols)
}

fn row_has_texture(frame: &[u8], stride: usize, y: usize, cols: &[usize]) -> bool {
    if cols.is_empty() {
        return false;
    }
    let base = y * stride;
    let mut min_lum = 255i32;
    let mut max_lum = 0i32;
    for &c in cols {
        let i = base + c * 4;
        let lum = (frame[i] as i32 + frame[i + 1] as i32 + frame[i + 2] as i32) / 3;
        if lum < min_lum {
            min_lum = lum;
        }
        if lum > max_lum {
            max_lum = lum;
        }
    }
    (max_lum - min_lum) >= 12
}

fn row_energy(frame: &[u8], stride: usize, y: usize, cols: &[usize]) -> f32 {
    if cols.len() < 2 {
        return 0.0;
    }
    let base = y * stride;
    let mut sum = 0u64;
    let mut prev_lum = {
        let i = base + cols[0] * 4;
        (frame[i] as i32 + frame[i + 1] as i32 + frame[i + 2] as i32) / 3
    };
    for &c in &cols[1..] {
        let i = base + c * 4;
        let lum = (frame[i] as i32 + frame[i + 1] as i32 + frame[i + 2] as i32) / 3;
        sum += (lum - prev_lum).unsigned_abs() as u64;
        prev_lum = lum;
    }
    (sum as f32) / ((cols.len() - 1) as f32)
}

/// Identifies columns that actually changed between `prev` and `curr` inside `[scroll_top..scroll_bottom)`
/// so fixed webpage sidebars and floating corner widgets do not distort overlap scoring.
fn select_active_columns(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    scroll_top: usize,
    scroll_bottom: usize,
    cols: &[usize],
) -> Vec<usize> {
    if cols.is_empty() || scroll_bottom <= scroll_top {
        return cols.to_vec();
    }
    let avail = scroll_bottom - scroll_top;
    let step = (avail / 24).max(1);
    let mut active = Vec::with_capacity(cols.len());

    for &c in cols {
        let mut sum = 0u64;
        let mut count = 0u64;
        let mut y = scroll_top;
        while y < scroll_bottom {
            let i = y * stride + c * 4;
            let d = (prev[i] as i32 - curr[i] as i32).unsigned_abs()
                + (prev[i + 1] as i32 - curr[i + 1] as i32).unsigned_abs()
                + (prev[i + 2] as i32 - curr[i + 2] as i32).unsigned_abs();
            sum += d as u64;
            count += 3;
            y += step;
        }
        if count > 0 && (sum as f32) / (count as f32) >= 2.0 {
            active.push(c);
        }
    }

    if active.len() >= 10 {
        active
    } else {
        cols.to_vec()
    }
}

/// Evaluates texture-weighted MAE across up to `max_samples` evenly spaced rows in `[scroll_top + dy .. scroll_bottom)`.
/// Also returns median per-row MAE so localized animations/ads do not break valid matches.
fn score_overlap_dy(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    scroll_top: usize,
    scroll_bottom: usize,
    dy: usize,
    active_cols: &[usize],
    energies: &[f32],
    max_samples: usize,
) -> (f32, f32) {
    let ov_start = scroll_top + dy;
    if scroll_bottom <= ov_start + 4 {
        return (255.0, 255.0);
    }
    let ov_h = scroll_bottom - ov_start;
    let step = (ov_h / max_samples).max(1);

    let mut weighted_sum = 0f32;
    let mut weight_total = 0f32;
    let mut row_vals = Vec::with_capacity(max_samples + 2);

    let mut y = ov_start;
    while y < scroll_bottom {
        let m = full_row_mae(prev, curr, stride, y, y - dy, active_cols).0;
        let w = if energies[y] >= 2.5 { 3.0f32 } else { 0.5f32 };
        weighted_sum += m * w;
        weight_total += w;
        row_vals.push(m);
        y += step;
    }

    if row_vals.is_empty() || weight_total <= 0.0 {
        return (255.0, 255.0);
    }

    let mid = row_vals.len() / 2;
    let (_, med, _) = row_vals
        .select_nth_unstable_by(mid, |a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    (weighted_sum / weight_total, *med)
}

pub fn stitch_frame(session: &mut LongshotSession, curr_frame: Vec<u8>) -> StitchOutcome {
    let w = session.region.width as usize;
    let h = session.region.height as usize;
    let stride = w * 4;
    if curr_frame.len() != h * stride || session.prev_frame.len() != h * stride || h < 32 || w < 16
    {
        return StitchOutcome::Unchanged;
    }

    let cols = sampled_columns(w);

    // 1. Check if any visual content changed at all
    let mut changed_rows = 0usize;
    let step_check = (h / 64).max(1);
    for y in (0..h).step_by(step_check) {
        let (mae, changed_cols) = full_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols);
        if mae >= 1.2 || changed_cols >= 2 {
            changed_rows += 1;
        }
    }
    if changed_rows == 0 {
        return StitchOutcome::Unchanged;
    }

    // 2. Texture-aware sticky header & footer detection (never locks blank whitespace margins)
    let max_sticky_top = h / 3;
    let mut sticky_top = 0usize;
    for y in 0..max_sticky_top {
        let (mae, changed_cols) = full_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols);
        if mae < 2.0 && changed_cols <= 1 {
            if row_has_texture(&session.prev_frame, stride, y, &cols) {
                sticky_top = y + 1;
            }
        } else {
            break;
        }
    }

    let min_sticky_bottom_y = (h * 2) / 3;
    let mut sticky_bottom = 0usize;
    for y in (min_sticky_bottom_y..h).rev() {
        let (mae, changed_cols) = full_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols);
        if mae < 2.0 && changed_cols <= 1 {
            if row_has_texture(&session.prev_frame, stride, y, &cols) {
                sticky_bottom = h - y;
            }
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

    let min_overlap = (avail / 8).clamp(24, 80);
    let max_dy = avail.saturating_sub(min_overlap);
    if max_dy < 2 {
        return StitchOutcome::Unchanged;
    }

    // 3. Active column masking & per-row energy weights
    let active_cols = select_active_columns(
        &session.prev_frame,
        &curr_frame,
        stride,
        scroll_top,
        scroll_bottom,
        &cols,
    );

    let mut energies = vec![0f32; h];
    for y in scroll_top..scroll_bottom {
        energies[y] = row_energy(&session.prev_frame, stride, y, &active_cols);
    }

    // 4. Stage 1 exhaustive coarse search (step=1 for small shifts <= 40px, step=2 above)
    let mut candidates: Vec<(usize, f32)> = Vec::new();
    let mut dy = 2usize;
    while dy <= max_dy {
        let (wmae, _med) = score_overlap_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            scroll_bottom,
            dy,
            &active_cols,
            &energies,
            24,
        );
        candidates.push((dy, wmae));
        dy += if dy < 40 { 1 } else { 2 };
    }

    if candidates.is_empty() {
        return StitchOutcome::NoOverlap;
    }

    candidates.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));

    let mut top_dys: Vec<usize> = Vec::with_capacity(6);
    for (cdy, _) in &candidates {
        if top_dys.iter().all(|&existing| existing.abs_diff(*cdy) >= 3) {
            top_dys.push(*cdy);
            if top_dys.len() >= 6 {
                break;
            }
        }
    }

    // 5. Stage 2 fine refinement (dy +- 2) with dense 48-row verification
    let mut best_dy = 0usize;
    let mut best_wmae = f32::MAX;
    let mut best_med = f32::MAX;

    for cand_dy in top_dys {
        let f_start = cand_dy.saturating_sub(2).max(2);
        let f_end = (cand_dy + 2).min(max_dy);
        for d in f_start..=f_end {
            let (wmae, med) = score_overlap_dy(
                &session.prev_frame,
                &curr_frame,
                stride,
                scroll_top,
                scroll_bottom,
                d,
                &active_cols,
                &energies,
                48,
            );
            if wmae < best_wmae {
                best_wmae = wmae;
                best_med = med;
                best_dy = d;
            }
        }
    }

    let (zero_wmae, _) = score_overlap_dy(
        &session.prev_frame,
        &curr_frame,
        stride,
        scroll_top,
        scroll_bottom,
        0,
        &active_cols,
        &energies,
        48,
    );

    let valid_match = best_dy >= 2
        && (best_wmae <= 12.0 || (best_wmae <= 22.0 && best_wmae < zero_wmae * 0.45))
        && best_wmae < zero_wmae * 0.78
        && best_med <= 18.0;

    if !valid_match {
        return StitchOutcome::NoOverlap;
    }

    // 6. Bridge scroll_bottom transitions so zero rows are lost at webpage top/bottom
    let trim_rows = session.committed_bottom_in_prev.saturating_sub(scroll_bottom);
    let flush_rows = scroll_bottom.saturating_sub(session.committed_bottom_in_prev);
    let curr_body_rows = (session.stitched_body.len() / stride)
        .saturating_sub(trim_rows)
        .saturating_add(flush_rows);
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
    } else if flush_rows > 0 {
        let f_start = session.committed_bottom_in_prev * stride;
        let f_end = scroll_bottom * stride;
        if f_end <= session.prev_frame.len() && f_start < f_end {
            session
                .stitched_body
                .extend_from_slice(&session.prev_frame[f_start..f_end]);
        }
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

pub fn scroll_probe_points(region: &LongshotRegion) -> [(i32, i32); 5] {
    let w = region.width as i32;
    let h = region.height as i32;
    let min_x = region.abs_x + 12;
    let max_x = (region.abs_x + w - 32).max(min_x);
    let min_y = region.abs_y + 16;
    let max_y = (region.abs_y + h - 16).max(min_y);

    let clamp_pt = |x: i32, y: i32| (x.clamp(min_x, max_x), y.clamp(min_y, max_y));

    [
        clamp_pt(region.abs_x + w / 2, region.abs_y + h / 2),
        clamp_pt(region.abs_x + (w * 3) / 4, region.abs_y + h / 2),
        clamp_pt(region.abs_x + w / 4, region.abs_y + (h * 2) / 3),
        clamp_pt(region.abs_x + w / 2, region.abs_y + (h * 3) / 4),
        clamp_pt(region.abs_x + w / 2, region.abs_y + h / 4),
    ]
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
pub fn set_cursor_pos(x: i32, y: i32) {
    use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;
    unsafe {
        let _ = SetCursorPos(x, y);
    }
}

#[cfg(not(windows))]
pub fn set_cursor_pos(_x: i32, _y: i32) {}

#[cfg(windows)]
pub fn send_wheel_down(delta_notches: i32) {
    use std::mem::size_of;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };

    let wheel_delta = (-120 * delta_notches.max(1)) as u32;
    unsafe {
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: wheel_delta,
                    dwFlags: MOUSEEVENTF_WHEEL,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let _ = SendInput(&[input], size_of::<INPUT>() as i32);
    }
}

#[cfg(not(windows))]
pub fn send_wheel_down(_delta_notches: i32) {}

#[cfg(windows)]
pub fn send_wheel_to_window_at(x: i32, y: i32, delta_notches: i32) {
    use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowThreadProcessId, PostMessageW, WindowFromPoint, WM_MOUSEWHEEL,
    };

    unsafe {
        let hwnd = WindowFromPoint(POINT { x, y });
        if hwnd.is_invalid() {
            return;
        }
        let mut target_pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut target_pid));
        if target_pid == 0 || target_pid == GetCurrentProcessId() {
            return;
        }
        let wheel_delta = (-120 * delta_notches.max(1)) as i16;
        let wparam = WPARAM(((wheel_delta as u16) as usize) << 16);
        let lparam = LPARAM((((y as i16) as u16 as isize) << 16) | ((x as i16) as u16 as isize));
        let _ = PostMessageW(hwnd, WM_MOUSEWHEEL, wparam, lparam);
    }
}

#[cfg(not(windows))]
pub fn send_wheel_to_window_at(_x: i32, _y: i32, _delta_notches: i32) {}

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
