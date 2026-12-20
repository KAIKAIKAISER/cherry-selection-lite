use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::{ExtendedColorType, ImageEncoder, RgbaImage};
use serde::Serialize;

pub struct CapturedMonitor {
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub preview_data_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotPreviewPayload {
    pub width: u32,
    pub height: u32,
    pub data_url: String,
}

fn encode_rgba_png(rgba: &[u8], width: u32, height: u32, fast: bool) -> Result<Vec<u8>, String> {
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
pub fn capture_active_monitor() -> Result<CapturedMonitor, String> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, CAPTUREBLT, DIB_RGB_COLORS, HGDIOBJ, MONITORINFO,
        MONITOR_DEFAULTTONEAREST, ROP_CODE, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    unsafe {
        let mut cursor = POINT { x: 0, y: 0 };
        let _ = GetCursorPos(&mut cursor);

        let hmon = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return Err("Failed to query active monitor info".to_string());
        }

        let mon_x = mi.rcMonitor.left;
        let mon_y = mi.rcMonitor.top;
        let width_i32 = (mi.rcMonitor.right - mi.rcMonitor.left).max(1);
        let height_i32 = (mi.rcMonitor.bottom - mi.rcMonitor.top).max(1);
        let width = width_i32 as u32;
        let height = height_i32 as u32;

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
        let blt_res = BitBlt(
            hdc_mem,
            0,
            0,
            width_i32,
            height_i32,
            hdc_screen,
            mon_x,
            mon_y,
            ROP_CODE(SRCCOPY.0 | CAPTUREBLT.0),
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

        let png = encode_rgba_png(&rgba, width, height, true)?;
        let preview_data_url = format!("data:image/png;base64,{}", BASE64.encode(&png));

        Ok(CapturedMonitor {
            monitor_x: mon_x,
            monitor_y: mon_y,
            width,
            height,
            rgba,
            preview_data_url,
        })
    }
}

#[cfg(not(windows))]
pub fn capture_active_monitor() -> Result<CapturedMonitor, String> {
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

    // Downscale huge screenshots (>2048px) to save bandwidth & vision tokens while keeping text crisp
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
