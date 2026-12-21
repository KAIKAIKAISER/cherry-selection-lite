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
    pub capturing: bool,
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
    pub capturing: bool,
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
            capturing: false, // Wait for user to click Start before capturing on mouse wheel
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
        self.max_height_reached = false;
        self.overlap_warning = false;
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
            capturing: self.capturing,
            max_height_reached: self.max_height_reached,
            overlap_warning: self.overlap_warning,
            preview_data_url,
        }
    }
}

/// Samples directly from `(stitched_body, current_footer)` into a compact preview buffer
/// without cloning the full multi-megabyte stitched RGBA buffer on every wheel tick.
fn build_preview_data_url_zero_clone(body: &[u8], footer: &[u8], w: u32, h: u32) -> String {
    if w == 0 || h == 0 {
        return String::new();
    }
    let src_w = w as usize;
    let src_h = h as usize;
    let stride = src_w * 4;
    let body_rows = body.len() / stride;

    let mut dst_w = src_w.min(420);
    let mut dst_h = ((src_h as f64) * (dst_w as f64 / src_w as f64)).round() as usize;
    dst_h = dst_h.clamp(1, 2400);
    if dst_h == 2400 && src_h > 0 {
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

fn sampled_columns(w: usize) -> Vec<usize> {
    let left = (w as f64 * 0.06) as usize;
    let right = w.saturating_sub((w as f64 * 0.08) as usize).max(left + 1);
    let span = right - left;
    let target = 64usize;
    let step = (span / target).max(1);
    (left..right).step_by(step).take(64).collect()
}

/// Computes trimmed row MAE across up to 64 sampled columns, discarding the worst 25% of columns.
/// This makes matching immune to nested scrollable blocks, floating badges, or live animations
/// covering up to a quarter of the capture width.
fn trimmed_row_mae(
    a: &[u8],
    b: &[u8],
    stride: usize,
    row_a: usize,
    row_b: usize,
    cols: &[usize],
) -> f32 {
    if cols.is_empty() {
        return 0.0;
    }
    let base_a = row_a * stride;
    let base_b = row_b * stride;
    let mut diffs = [0u16; 64];
    let n = cols.len().min(64);
    for (i, &c) in cols.iter().take(n).enumerate() {
        let ia = base_a + c * 4;
        let ib = base_b + c * 4;
        let d = (a[ia] as i32 - b[ib] as i32).unsigned_abs()
            + (a[ia + 1] as i32 - b[ib + 1] as i32).unsigned_abs()
            + (a[ia + 2] as i32 - b[ib + 2] as i32).unsigned_abs();
        diffs[i] = d as u16;
    }
    let slice = &mut diffs[..n];
    let keep = ((n * 3) / 4).max(1);
    slice.select_nth_unstable(keep - 1);
    let mut sum = 0u64;
    for &v in &slice[..keep] {
        sum += v as u64;
    }
    (sum as f32) / ((keep * 3) as f32)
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

fn trimmed_strip_mae(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    prev_start: usize,
    curr_start: usize,
    strip_h: usize,
    cols: &[usize],
) -> f32 {
    let row_step = if strip_h > 28 { 2 } else { 1 };
    let mut sum = 0f32;
    let mut rows = 0usize;
    for r in (0..strip_h).step_by(row_step) {
        sum += trimmed_row_mae(prev, curr, stride, prev_start + r, curr_start + r, cols);
        rows += 1;
    }
    if rows == 0 {
        return 255.0;
    }
    sum / (rows as f32)
}

fn find_best_dy(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    scroll_top: usize,
    ref_end: usize,
    strip_h: usize,
    cols: &[usize],
) -> Option<(usize, f32, f32)> {
    if ref_end < scroll_top + strip_h + 3 {
        return None;
    }
    let ref_start = ref_end - strip_h;
    let max_dy = ref_start.saturating_sub(scroll_top);
    if max_dy < 3 {
        return None;
    }

    let zero_mae = trimmed_strip_mae(prev, curr, stride, ref_start, ref_start, strip_h, cols);

    // Coarse search (step 2)
    let mut best_dy = 3usize;
    let mut best_mae = f32::MAX;
    for dy in (3..=max_dy).step_by(2) {
        let mae = trimmed_strip_mae(prev, curr, stride, ref_start, ref_start - dy, strip_h, cols);
        if mae < best_mae {
            best_mae = mae;
            best_dy = dy;
        }
    }

    // Fine search around best_dy
    let f_start = best_dy.saturating_sub(2).max(3);
    let f_end = (best_dy + 2).min(max_dy);
    for dy in f_start..=f_end {
        let mae = trimmed_strip_mae(prev, curr, stride, ref_start, ref_start - dy, strip_h, cols);
        if mae < best_mae {
            best_mae = mae;
            best_dy = dy;
        }
    }

    Some((best_dy, best_mae, zero_mae))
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

    // Quick 32-row trimmed change check (leaves prev_frame untouched when static)
    let mut changed_rows = 0usize;
    let step_check = (h / 32).max(1);
    for y in (0..h).step_by(step_check) {
        if trimmed_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) >= 2.2 {
            changed_rows += 1;
        }
    }
    if changed_rows == 0 {
        return StitchOutcome::Unchanged;
    }

    // Detect sticky header/footer with trimmed MAE (capped to h/4 each so inner-box tails never eat the range)
    let max_sticky_top = h / 4;
    let mut sticky_top = 0usize;
    for y in 0..max_sticky_top {
        if trimmed_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) < 2.5 {
            sticky_top += 1;
        } else {
            break;
        }
    }

    let min_sticky_bottom_y = (h * 3) / 4;
    let mut sticky_bottom = 0usize;
    for y in (min_sticky_bottom_y..h).rev() {
        if trimmed_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &cols) < 2.5 {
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
    // Compact strip_h allows matching scrolls up to ~85% of the frame height in one mouse flick
    let strip_h = (avail / 6).clamp(20, 48).min(avail.saturating_sub(8));
    if strip_h < 12 {
        return StitchOutcome::Unchanged;
    }

    // Candidate 1: high-texture strip near scroll_bottom (stays in lower half)
    let mut ref_end_1 = scroll_bottom;
    let min_ref_end = scroll_top + avail / 2;
    while ref_end_1 > min_ref_end + strip_h
        && strip_variance(&session.prev_frame, stride, ref_end_1 - strip_h, ref_end_1, &cols)
            < 3.5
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

    // Candidate 2: 3/4 height fallback (escapes nested boxes overlapping bottom)
    if best.map(|(_, m, _)| m > 10.0).unwrap_or(true) {
        let ref_end_2 = (scroll_top + (avail * 3) / 4).min(scroll_bottom);
        if let Some(cand) = find_best_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            ref_end_2,
            strip_h,
            &cols,
        ) {
            if best.map(|(_, m, _)| cand.1 < m).unwrap_or(true) {
                best = Some(cand);
            }
        }
    }

    // Candidate 3: 5/8 height fallback
    if best.map(|(_, m, _)| m > 10.0).unwrap_or(true) {
        let ref_end_3 = (scroll_top + (avail * 5) / 8).min(scroll_bottom);
        if let Some(cand) = find_best_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            ref_end_3,
            strip_h,
            &cols,
        ) {
            if best.map(|(_, m, _)| cand.1 < m).unwrap_or(true) {
                best = Some(cand);
            }
        }
    }

    let Some((best_dy, best_mae, zero_mae)) = best else {
        return StitchOutcome::NoOverlap;
    };

    // Guard against matching a static strip or unshifted inner-box frame
    if best_dy < 3 || best_mae > 16.0 || !(best_mae < zero_mae * 0.85 || zero_mae > 12.0) {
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
