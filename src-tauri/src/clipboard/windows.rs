//! All formats are prepared before opening the clipboard; Windows owns transferred handles.
use std::{ffi::c_void, ptr::{null, null_mut}, sync::Mutex, time::Duration};
use anyhow::{Result, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use windows_sys::Win32::{
    Foundation::{GlobalFree, HWND},
    System::{DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData}, Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE}},
};
use super::ChartCopy;

static COPYING: Mutex<()> = Mutex::new(());
fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }

// These small ABI declarations avoid adding GDI+/UI feature sets or image dependencies.
#[link(name = "user32")]
unsafe extern "system" {
    fn CreateWindowExW(ex: u32, class: *const u16, name: *const u16, style: u32, x: i32, y: i32, w: i32, h: i32, parent: HWND, menu: *mut c_void, instance: *mut c_void, param: *mut c_void) -> HWND;
    fn DestroyWindow(window: HWND) -> i32;
}
struct Owner(HWND);
impl Drop for Owner { fn drop(&mut self) { unsafe { DestroyWindow(self.0); } } }
struct Clipboard;
impl Drop for Clipboard { fn drop(&mut self) { unsafe { CloseClipboard(); } } }
struct Memory(*mut c_void);
impl Drop for Memory { fn drop(&mut self) { if !self.0.is_null() { unsafe { GlobalFree(self.0); } } } }
impl Memory {
    fn new(bytes: &[u8]) -> Result<Self> {
        unsafe {
            let memory = Self(GlobalAlloc(GMEM_MOVEABLE, bytes.len()));
            ensure!(!memory.0.is_null(), "Windows could not allocate clipboard memory.");
            let target = GlobalLock(memory.0);
            ensure!(!target.is_null(), "Windows could not lock clipboard memory.");
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), target.cast(), bytes.len());
            GlobalUnlock(memory.0);
            Ok(memory)
        }
    }
}
fn registered(name: &str) -> Result<u32> {
    let id = unsafe { RegisterClipboardFormatW(wide(name).as_ptr()) };
    ensure!(id != 0, "Windows could not register the {name} clipboard format.");
    Ok(id)
}

pub fn copy(chart: &ChartCopy) -> Result<()> {
    let _copying = COPYING.lock().map_err(|_| anyhow::anyhow!("The clipboard is unavailable."))?;
    let mut formats = Vec::new();
    if let Some(gvml) = super::office::build(chart)? { formats.push((registered("Art::GVML ClipFormat")?, Memory::new(&gvml)?)); }
    if let Some(png) = &chart.png_base64 {
        let png = BASE64_STANDARD.decode(png)?;
        let dib = png_dib(&png)?;
        formats.push((registered("PNG")?, Memory::new(&png)?));
        formats.push((8, Memory::new(&dib)?)); // CF_DIB
    }
    // A heatmap has no native Office chart. PowerPoint prefers HTML (an image and a table, two
    // shapes) and then plain text over a picture, so an image-only copy offers just the image.
    let image_only = chart.kind == "heatmap" && chart.png_base64.is_some();
    if !image_only {
        formats.push((registered("HTML Format")?, Memory::new(&super::html_format(&super::html_fragment(chart)))?));
        let text: Vec<u8> = wide(&super::text(chart)).iter().flat_map(|v| v.to_le_bytes()).collect();
        formats.push((13, Memory::new(&text)?)); // CF_UNICODETEXT
    }
    unsafe {
        // A real, hidden window is required: EmptyClipboard with a NULL owner prevents SetClipboardData.
        let owner = Owner(CreateWindowExW(0, wide("STATIC").as_ptr(), wide("Plumo clipboard").as_ptr(), 0, 0, 0, 0, 0, -3isize as HWND, null_mut(), null_mut(), null_mut()));
        ensure!(!owner.0.is_null(), "Windows could not create the clipboard owner.");
        let mut opened = false;
        for _ in 0..8 {
            if OpenClipboard(owner.0) != 0 { opened = true; break; }
            std::thread::sleep(Duration::from_millis(40));
        }
        ensure!(opened, "Another app is using the clipboard. Try copying again.");
        let _clipboard = Clipboard;
        ensure!(EmptyClipboard() != 0, "Windows could not clear the clipboard.");
        for (format, mut memory) in formats {
            ensure!(!SetClipboardData(format, memory.0).is_null(), "Windows could not write clipboard format {format}.");
            memory.0 = null_mut();
        }
    }
    Ok(())
}

#[repr(C)]
struct Startup { version: u32, callback: *const c_void, no_thread: i32, no_codecs: i32 }
#[repr(C)]
struct Rect { x: i32, y: i32, width: i32, height: i32 }
#[repr(C)]
struct BitmapData { width: u32, height: u32, stride: i32, format: i32, pixels: *mut u8, reserved: usize }
#[link(name = "gdiplus")]
unsafe extern "system" {
    fn GdiplusStartup(token: *mut usize, input: *const Startup, output: *mut c_void) -> i32;
    fn GdiplusShutdown(token: usize);
    fn GdipCreateBitmapFromStream(stream: *mut c_void, bitmap: *mut *mut c_void) -> i32;
    fn GdipGetImageWidth(bitmap: *mut c_void, width: *mut u32) -> i32;
    fn GdipGetImageHeight(bitmap: *mut c_void, height: *mut u32) -> i32;
    fn GdipBitmapLockBits(bitmap: *mut c_void, rect: *const Rect, flags: u32, format: i32, data: *mut BitmapData) -> i32;
    fn GdipBitmapUnlockBits(bitmap: *mut c_void, data: *mut BitmapData) -> i32;
    fn GdipDisposeImage(bitmap: *mut c_void) -> i32;
}
#[link(name = "shlwapi")]
unsafe extern "system" { fn SHCreateMemStream(data: *const u8, size: u32) -> *mut c_void; }
struct Gdi(usize);
impl Drop for Gdi { fn drop(&mut self) { unsafe { GdiplusShutdown(self.0); } } }
struct Image(*mut c_void);
impl Drop for Image { fn drop(&mut self) { unsafe { GdipDisposeImage(self.0); } } }
struct Stream(*mut c_void);
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe {
            let vtable = *(self.0 as *const *const *const c_void);
            let release: unsafe extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(*vtable.add(2));
            release(self.0);
        }
    }
}

/// Decode with Windows' PNG codec, then emit a bottom-up, opaque 32-bit BITMAPINFOHEADER DIB.
fn png_dib(png: &[u8]) -> Result<Vec<u8>> {
    ensure!(png.starts_with(b"\x89PNG\r\n\x1a\n") && png.len() <= u32::MAX as usize, "The chart image is not a PNG.");
    unsafe {
        let mut token = 0;
        ensure!(GdiplusStartup(&mut token, &Startup { version: 1, callback: null(), no_thread: 0, no_codecs: 0 }, null_mut()) == 0, "Windows could not start the image decoder.");
        let _gdi = Gdi(token);
        let stream = Stream(SHCreateMemStream(png.as_ptr(), png.len() as u32));
        ensure!(!stream.0.is_null(), "Windows could not read the chart image.");
        let mut bitmap = null_mut();
        ensure!(GdipCreateBitmapFromStream(stream.0, &mut bitmap) == 0, "Windows could not decode the chart PNG.");
        let image = Image(bitmap);
        let (mut width, mut height) = (0, 0);
        ensure!(GdipGetImageWidth(image.0, &mut width) == 0 && GdipGetImageHeight(image.0, &mut height) == 0, "Windows could not read the chart image size.");
        ensure!(width > 0 && height > 0 && width <= 16384 && height <= 16384 && u64::from(width) * u64::from(height) <= 32_000_000, "The chart image is too large.");
        let mut data: BitmapData = std::mem::zeroed();
        ensure!(GdipBitmapLockBits(image.0, &Rect { x: 0, y: 0, width: width as i32, height: height as i32 }, 1, 0x26200A, &mut data) == 0, "Windows could not read the chart pixels.");
        let size = width * height * 4;
        let mut dib = Vec::with_capacity(40 + size as usize);
        for value in [40, width, height, 0x00200001, 0, size, 0, 0, 0, 0] { dib.extend_from_slice(&value.to_le_bytes()); }
        for y in (0..height).rev() {
            let row = std::slice::from_raw_parts(data.pixels.offset(y as isize * data.stride as isize), width as usize * 4);
            for pixel in row.chunks_exact(4) {
                let alpha = u32::from(pixel[3]);
                for channel in &pixel[..3] { dib.push(((u32::from(*channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8); }
                dib.push(255);
            }
        }
        GdipBitmapUnlockBits(image.0, &mut data);
        Ok(dib)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn png_converts_to_dib_and_rejects_invalid_images() {
        let png = BASE64_STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=").unwrap();
        let dib = png_dib(&png).unwrap();
        assert_eq!(&dib[..4], &40u32.to_le_bytes());
        assert_eq!(dib.len(), 44);
        assert!(png_dib(b"bad").is_err());
    }
}
