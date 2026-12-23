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

    let mut dst_w = src_w.min(480);
    let mut dst_h = ((src_h as f64) * (dst_w as f64 / src_w as f64)).round() as usize;
    dst_h = dst_h.clamp(1, 2800);
    if dst_h == 2800 && src_h > 0 {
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

/// Fast coarse difference across a 32x32 grid returning `(mean_mae, max_row_mae)`
/// so small webpage-end shifts and narrow inner scroll containers are both detected.
pub fn frame_quick_diff(a: &[u8], b: &[u8], width: u32, height: u32) -> (f32, f32) {
    let w = width as usize;
    let h = height as usize;
    let stride = w * 4;
    if w == 0 || h == 0 || a.len() != h * stride || b.len() != h * stride {
        return (255.0, 255.0);
    }

    let left = ((w as f64) * 0.01) as usize;
    let right = w.saturating_sub(20).max(left + 1);
    let col_step = ((right - left) / 32).max(1);
    let row_step = (h / 32).max(1);

    let mut sum = 0u64;
    let mut samples = 0u64;
    let mut max_row_mae = 0f32;
    for y in (0..h).step_by(row_step) {
        let row_base = y * stride;
        let mut row_sum = 0u64;
        let mut row_samples = 0u64;
        for x in (left..right).step_by(col_step) {
            let i = row_base + x * 4;
            let d = (a[i] as i32 - b[i] as i32).unsigned_abs()
                + (a[i + 1] as i32 - b[i + 1] as i32).unsigned_abs()
                + (a[i + 2] as i32 - b[i + 2] as i32).unsigned_abs();
            row_sum += d as u64;
            row_samples += 3;
        }
        if row_samples > 0 {
            let r_mae = (row_sum as f32) / (row_samples as f32);
            if r_mae > max_row_mae {
                max_row_mae = r_mae;
            }
            sum += row_sum;
            samples += row_samples;
        }
    }

    if samples == 0 {
        (0.0, 0.0)
    } else {
        ((sum as f32) / (samples as f32), max_row_mae)
    }
}

fn sampled_columns(w: usize) -> Vec<usize> {
    let left = ((w as f64) * 0.01) as usize;
    let right = w.saturating_sub(20).max(left + 1);
    let span = right - left;
    let step = (span / 160).max(1);
    (left..right).step_by(step).take(160).collect()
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

fn select_active_columns_2d(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    h: usize,
    cols: &[usize],
) -> Vec<usize> {
    if cols.is_empty() || h == 0 {
        return cols.to_vec();
    }
    let step = (h / 48).max(1);
    let mut active = Vec::with_capacity(cols.len());

    for &c in cols {
        let mut changed_rows = 0usize;
        let mut max_diff = 0u32;
        let mut y = 0usize;
        while y < h {
            let i = y * stride + c * 4;
            let d = (prev[i] as i32 - curr[i] as i32).unsigned_abs()
                + (prev[i + 1] as i32 - curr[i + 1] as i32).unsigned_abs()
                + (prev[i + 2] as i32 - curr[i + 2] as i32).unsigned_abs();
            if d >= 18 {
                changed_rows += 1;
            }
            if d > max_diff {
                max_diff = d;
            }
            y += step;
        }
        if changed_rows >= 2 || max_diff >= 36 {
            active.push(c);
        }
    }

    if active.len() >= 8 {
        active
    } else {
        cols.to_vec()
    }
}

/// Evaluates ink/edge-weighted L1 MAE, median row MAE, and optional Pearson NCC
/// across evenly spaced rows in `[scroll_top + dy .. scroll_bottom)`.
fn score_overlap_dy(
    prev: &[u8],
    curr: &[u8],
    stride: usize,
    scroll_top: usize,
    scroll_bottom: usize,
    dy: usize,
    active_cols: &[usize],
    prev_energies: &[f32],
    curr_energies: &[f32],
    max_samples: usize,
    compute_ncc: bool,
) -> (f32, f32, f32) {
    let ov_start = scroll_top + dy;
    if scroll_bottom <= ov_start + 4 {
        return (255.0, 255.0, 0.0);
    }
    let ov_h = scroll_bottom - ov_start;
    let step = (ov_h / max_samples).max(1);

    let mut weighted_sum = 0f32;
    let mut weight_total = 0f32;
    let mut row_vals = Vec::with_capacity(max_samples + 2);

    let mut n = 0f64;
    let mut sum_a = 0f64;
    let mut sum_b = 0f64;
    let mut sum_aa = 0f64;
    let mut sum_bb = 0f64;
    let mut sum_ab = 0f64;

    let mut y = ov_start;
    while y < scroll_bottom {
        let cy = y - dy;
        let m = full_row_mae(prev, curr, stride, y, cy, active_cols).0;
        let has_ink = prev_energies[y] >= 1.5 || curr_energies[cy] >= 1.5;
        let w = if has_ink { 4.0f32 } else { 0.25f32 };
        weighted_sum += m * w;
        weight_total += w;
        row_vals.push(m);

        if compute_ncc {
            let col_stride = (active_cols.len() / 48).max(1);
            let base_a = y * stride;
            let base_b = cy * stride;
            for &c in active_cols.iter().step_by(col_stride) {
                let ia = base_a + c * 4;
                let ib = base_b + c * 4;
                let la = (prev[ia] as f64 + prev[ia + 1] as f64 + prev[ia + 2] as f64) / 3.0;
                let lb = (curr[ib] as f64 + curr[ib + 1] as f64 + curr[ib + 2] as f64) / 3.0;
                n += 1.0;
                sum_a += la;
                sum_b += lb;
                sum_aa += la * la;
                sum_bb += lb * lb;
                sum_ab += la * lb;
            }
        }

        y += step;
    }

    if row_vals.is_empty() || weight_total <= 0.0 {
        return (255.0, 255.0, 0.0);
    }

    let ink_mae = weighted_sum / weight_total;
    let mid = row_vals.len() / 2;
    let (_, med, _) = row_vals
        .select_nth_unstable_by(mid, |a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let ncc = if !compute_ncc || n < 4.0 {
        1.0
    } else {
        let cov = sum_ab - (sum_a * sum_b) / n;
        let var_a = (sum_aa - (sum_a * sum_a) / n).max(0.0);
        let var_b = (sum_bb - (sum_b * sum_b) / n).max(0.0);
        let denom = (var_a * var_b).sqrt();
        if denom < 1e-3 {
            if ink_mae <= 2.0 {
                1.0
            } else {
                0.0
            }
        } else {
            (cov / denom) as f32
        }
    };

    (ink_mae, *med, ncc)
}

pub fn stitch_frame(session: &mut LongshotSession, curr_frame: Vec<u8>) -> StitchOutcome {
    let w = session.region.width as usize;
    let h = session.region.height as usize;
    let stride = w * 4;
    if curr_frame.len() != h * stride || session.prev_frame.len() != h * stride || h < 64 || w < 16
    {
        return StitchOutcome::Unchanged;
    }

    let cols = sampled_columns(w);

    // 1. 2D moving column isolation across full frame height (ignores static sidebars & page borders)
    let active_cols = select_active_columns_2d(&session.prev_frame, &curr_frame, stride, h, &cols);

    // 2. Scan rows strictly inside active_cols to locate exact vertical moving band
    let mut first_changed_y: Option<usize> = None;
    let mut last_changed_y: Option<usize> = None;
    for y in 0..h {
        let (mae, changed_cnt) = full_row_mae(&session.prev_frame, &curr_frame, stride, y, y, &active_cols);
        if mae >= 1.0 || changed_cnt >= 2 || (changed_cnt >= 1 && mae >= 0.5) {
            if first_changed_y.is_none() {
                first_changed_y = Some(y);
            }
            last_changed_y = Some(y);
        }
    }

    let (Some(first_changed), Some(last_changed)) = (first_changed_y, last_changed_y) else {
        return StitchOutcome::Unchanged;
    };

    // 3. Identify real textured static headers/footers strictly within active_cols
    let max_scroll_top = (h * 3) / 5;
    let min_scroll_bottom = (h * 2) / 5;

    let mut sticky_top = 0usize;
    let top_scan_end = first_changed.min(max_scroll_top);
    for y in 0..top_scan_end {
        if row_energy(&session.prev_frame, stride, y, &active_cols) >= 1.5 {
            sticky_top = y + 1;
        }
    }

    let mut sticky_bottom = 0usize;
    let bottom_scan_start = (last_changed + 1).max(min_scroll_bottom);
    if bottom_scan_start < h {
        for y in (bottom_scan_start..h).rev() {
            if row_energy(&session.prev_frame, stride, y, &active_cols) >= 1.5 {
                sticky_bottom = h - y;
            }
        }
    }

    let mut scroll_top = if sticky_top > 0 {
        (sticky_top + 2).min(max_scroll_top)
    } else {
        0
    };
    let mut scroll_bottom = if sticky_bottom > 0 {
        h.saturating_sub(sticky_bottom + 2).max(min_scroll_bottom)
    } else {
        h
    };

    if scroll_bottom < scroll_top + 64 {
        scroll_top = 0;
        scroll_bottom = h;
    }

    let avail = scroll_bottom - scroll_top;
    let min_overlap = (avail / 6).clamp(16, 96);
    let max_dy = avail.saturating_sub(min_overlap);
    if max_dy < 1 {
        return StitchOutcome::Unchanged;
    }

    let mut prev_energies = vec![0f32; h];
    let mut curr_energies = vec![0f32; h];
    for y in scroll_top..scroll_bottom {
        prev_energies[y] = row_energy(&session.prev_frame, stride, y, &active_cols);
        curr_energies[y] = row_energy(&curr_frame, stride, y, &active_cols);
    }

    // 4. Stage 1 exhaustive coarse search (step=1 for dy <= 48, step=2 above)
    let mut candidates: Vec<(usize, f32)> = Vec::new();
    let mut dy = 1usize;
    while dy <= max_dy {
        let (ink_mae, _med, _) = score_overlap_dy(
            &session.prev_frame,
            &curr_frame,
            stride,
            scroll_top,
            scroll_bottom,
            dy,
            &active_cols,
            &prev_energies,
            &curr_energies,
            24,
            false,
        );
        candidates.push((dy, ink_mae));
        dy += if dy < 48 { 1 } else { 2 };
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

    // 5. Stage 2 fine refinement (dy +- 2) with dense 48-row ink-MAE + Pearson NCC
    let mut best_dy = 0usize;
    let mut best_ink_mae = f32::MAX;
    let mut best_med_mae = f32::MAX;
    let mut best_ncc = 0f32;

    for cand_dy in top_dys {
        let f_start = cand_dy.saturating_sub(2).max(1);
        let f_end = (cand_dy + 2).min(max_dy);
        for d in f_start..=f_end {
            let (ink_mae, med_mae, ncc) = score_overlap_dy(
                &session.prev_frame,
                &curr_frame,
                stride,
                scroll_top,
                scroll_bottom,
                d,
                &active_cols,
                &prev_energies,
                &curr_energies,
                48,
                true,
            );
            if ink_mae < best_ink_mae {
                best_ink_mae = ink_mae;
                best_med_mae = med_mae;
                best_ncc = ncc;
                best_dy = d;
            }
        }
    }

    let (zero_ink_mae, _, _) = score_overlap_dy(
        &session.prev_frame,
        &curr_frame,
        stride,
        scroll_top,
        scroll_bottom,
        0,
        &active_cols,
        &prev_energies,
        &curr_energies,
        48,
        false,
    );

    let improvement_ratio = if best_dy <= 32 { 0.85 } else { 0.72 };
    let valid_match = best_dy >= 1
        && (best_ink_mae <= 10.0 || (best_ink_mae <= 22.0 && best_ncc >= 0.85))
        && (best_ink_mae < zero_ink_mae * improvement_ratio
            || (best_ink_mae <= 2.5 && zero_ink_mae >= 3.0 && best_ncc >= 0.90))
        && best_med_mae <= 16.0
        && (best_ncc >= 0.72 || best_ink_mae <= 4.0);

    if !valid_match {
        return StitchOutcome::NoOverlap;
    }

    // 6. Bridge scroll_bottom transitions + mid-overlap seam compositing
    let trim_rows = session.committed_bottom_in_prev.saturating_sub(scroll_bottom);
    let flush_rows = scroll_bottom.saturating_sub(session.committed_bottom_in_prev);
    let body_rows_after_bridge = (session.stitched_body.len() / stride)
        .saturating_sub(trim_rows)
        .saturating_add(flush_rows);
    let footer_rows = h - scroll_bottom;
    if body_rows_after_bridge + best_dy + footer_rows > MAX_LONGSHOT_HEIGHT {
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

    let overlap_avail = avail.saturating_sub(best_dy);
    let repaint_overlap = (overlap_avail / 3)
        .min(96)
        .min(body_rows_after_bridge.saturating_sub(scroll_top));
    if repaint_overlap > 0 {
        let new_len = session
            .stitched_body
            .len()
            .saturating_sub(repaint_overlap * stride);
        session.stitched_body.truncate(new_len);
    }

    let append_start = scroll_bottom.saturating_sub(best_dy + repaint_overlap) * stride;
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

pub fn scroll_probe_points(region: &LongshotRegion) -> [(i32, i32); 7] {
    let w = region.width as i32;
    let h = region.height as i32;
    let min_x = region.abs_x + 16;
    let max_x = (region.abs_x + w - 32).max(min_x);
    let min_y = region.abs_y + 16;
    let max_y = (region.abs_y + h - 16).max(min_y);

    let clamp_pt = |x: i32, y: i32| (x.clamp(min_x, max_x), y.clamp(min_y, max_y));

    [
        clamp_pt(region.abs_x + w / 2, region.abs_y + h / 2),
        clamp_pt(region.abs_x + (w * 3) / 4, region.abs_y + h / 2),
        clamp_pt(region.abs_x + w / 2, region.abs_y + (h * 3) / 4),
        clamp_pt(region.abs_x + (w * 3) / 4, region.abs_y + (h * 3) / 4),
        clamp_pt(region.abs_x + w / 2, region.abs_y + h / 4),
        clamp_pt(region.abs_x + w / 4, region.abs_y + h / 2),
        clamp_pt(region.abs_x + w / 4, region.abs_y + (h * 3) / 4),
    ]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WheelMode {
    ChildPostMessage,
    RootPostMessage,
    SendInputFallback,
}

#[cfg(windows)]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    unsafe {
        let mut pt = POINT::default();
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
struct WheelTargetEnumCtx {
    px: i32,
    py: i32,
    own_pid: u32,
    found: Option<windows::Win32::Foundation::HWND>,
}

#[cfg(windows)]
unsafe extern "system" fn enum_wheel_target_proc(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::BOOL {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::{BOOL, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    };

    let ctx = &mut *(lparam.0 as *mut WheelTargetEnumCtx);
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 || pid == ctx.own_pid {
        return BOOL(1);
    }
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() || !IsWindowEnabled(hwnd).as_bool() {
        return BOOL(1);
    }

    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    let pass_through = WS_EX_LAYERED.0 | WS_EX_TRANSPARENT.0;
    if (ex_style & pass_through) == pass_through {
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

    let mut rc = RECT::default();
    if GetWindowRect(hwnd, &mut rc).is_err() {
        return BOOL(1);
    }
    if ctx.px >= rc.left && ctx.px < rc.right && ctx.py >= rc.top && ctx.py < rc.bottom {
        ctx.found = Some(hwnd);
        return BOOL(0);
    }

    BOOL(1)
}

#[cfg(windows)]
fn resolve_root_window_at(px: i32, py: i32) -> Option<windows::Win32::Foundation::HWND> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    unsafe {
        let mut ctx = WheelTargetEnumCtx {
            px,
            py,
            own_pid: GetCurrentProcessId(),
            found: None,
        };
        let _ = EnumWindows(
            Some(enum_wheel_target_proc),
            LPARAM((&mut ctx as *mut WheelTargetEnumCtx) as isize),
        );
        ctx.found
    }
}

/// Dispatches a mouse wheel scroll using one of three strategies:
/// - `ChildPostMessage`: sends `WM_MOUSEWHEEL` directly to the deepest child window under `(px, py)`
///   while stopping above Chromium's `"Intermediate D3D Window"`.
/// - `RootPostMessage`: sends `WM_MOUSEWHEEL` directly to the top-level window under `(px, py)`.
/// - `SendInputFallback`: synthesizes hardware `MOUSEEVENTF_WHEEL`, preserving cursor if already inside
///   `region`, or restoring cursor immediately after if temporarily positioned at `(px, py)`.
#[cfg(windows)]
pub fn send_wheel_step(
    px: i32,
    py: i32,
    wheel_delta: i32,
    mode: WheelMode,
    region: &LongshotRegion,
) {
    use std::mem::size_of;
    use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
    use windows::Win32::Graphics::Gdi::ScreenToClient;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        ChildWindowFromPointEx, GetClassNameW, GetCursorPos, PostMessageW, SetCursorPos,
        CWP_SKIPDISABLED, CWP_SKIPINVISIBLE, CWP_SKIPTRANSPARENT, WM_MOUSEWHEEL,
    };

    unsafe {
        match mode {
            WheelMode::ChildPostMessage | WheelMode::RootPostMessage => {
                let Some(mut target) = resolve_root_window_at(px, py) else {
                    return;
                };

                if mode == WheelMode::ChildPostMessage {
                    let flags = CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT;
                    let mut class_buf = [0u16; 128];
                    for _ in 0..16 {
                        let mut client_pt = POINT { x: px, y: py };
                        if !ScreenToClient(target, &mut client_pt).as_bool() {
                            break;
                        }
                        let child = ChildWindowFromPointEx(target, client_pt, flags);
                        if child.is_invalid() || child == target {
                            break;
                        }
                        let len = GetClassNameW(child, &mut class_buf);
                        if len > 0 {
                            let cls = String::from_utf16_lossy(&class_buf[..len as usize]);
                            if cls == "Intermediate D3D Window" {
                                break;
                            }
                        }
                        target = child;
                    }
                }

                let delta = wheel_delta as i16;
                let wparam = WPARAM(((delta as u16) as usize) << 16);
                let lparam = LPARAM(
                    (((py as i16) as u16 as isize) << 16) | (((px as i16) as u16 as isize) & 0xFFFF),
                );
                let _ = PostMessageW(target, WM_MOUSEWHEEL, wparam, lparam);
            }
            WheelMode::SendInputFallback => {
                let mut saved = POINT::default();
                let has_saved = GetCursorPos(&mut saved).is_ok();
                let min_x = region.abs_x + 4;
                let max_x = region.abs_x + (region.width as i32) - 4;
                let min_y = region.abs_y + 4;
                let max_y = region.abs_y + (region.height as i32) - 4;
                let cursor_in_region = has_saved
                    && saved.x >= min_x
                    && saved.x <= max_x
                    && saved.y >= min_y
                    && saved.y <= max_y;

                if !cursor_in_region {
                    let _ = SetCursorPos(px, py);
                    std::thread::sleep(std::time::Duration::from_millis(6));
                }

                let input = INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dx: 0,
                            dy: 0,
                            mouseData: wheel_delta as u32,
                            dwFlags: MOUSEEVENTF_WHEEL,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                };
                let _ = SendInput(&[input], size_of::<INPUT>() as i32);

                if !cursor_in_region && has_saved {
                    std::thread::sleep(std::time::Duration::from_millis(4));
                    let _ = SetCursorPos(saved.x, saved.y);
                }
            }
        }
    }
}

#[cfg(not(windows))]
pub fn send_wheel_step(
    _px: i32,
    _py: i32,
    _wheel_delta: i32,
    _mode: WheelMode,
    _region: &LongshotRegion,
) {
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
