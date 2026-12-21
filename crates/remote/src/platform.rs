use crate::protocol::*;
use anyhow::{Result, ensure};
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    Security::Cryptography::*,
    System::StationsAndDesktops::*,
    UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

pub fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into()?,
        pbData: bytes.as_ptr() as _,
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        ensure!(ok != 0);
        let data = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(data)
    }
}
pub struct Hotkey;
impl Hotkey {
    pub fn register(key: u32) -> Result<Self> {
        ensure!(
            (119..=122).contains(&key)
                && unsafe {
                    RegisterHotKey(null_mut(), 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, key)
                } != 0
        );
        Ok(Self)
    }
    pub fn pressed() -> bool {
        unsafe {
            PeekMessageW(
                &mut MSG::default(),
                null_mut(),
                WM_HOTKEY,
                WM_HOTKEY,
                PM_REMOVE,
            ) != 0
        }
    }
}
impl Drop for Hotkey {
    fn drop(&mut self) {
        unsafe {
            UnregisterHotKey(null_mut(), 1);
        }
    }
}
pub fn unlocked() -> bool {
    unsafe {
        let desktop = OpenInputDesktop(0, 0, DESKTOP_READOBJECTS);
        if desktop.is_null() {
            return false;
        }
        let mut name = [0u16; 128];
        let ok =
            GetUserObjectInformationW(desktop, UOI_NAME, name.as_mut_ptr().cast(), 256, null_mut());
        CloseDesktop(desktop);
        ok != 0 && wide(&name).eq_ignore_ascii_case("default")
    }
}
fn wide(s: &[u16]) -> String {
    String::from_utf16_lossy(s.split(|c| *c == 0).next().unwrap_or_default())
}
unsafe extern "system" fn collect(h: HMONITOR, _: HDC, _: *mut RECT, ctx: LPARAM) -> i32 {
    unsafe {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(h, &mut info.monitorInfo) == 0 {
            return 1;
        }
        let mut mode = DEVMODEW {
            dmSize: size_of::<DEVMODEW>() as _,
            ..Default::default()
        };
        if EnumDisplaySettingsW(info.szDevice.as_ptr(), ENUM_CURRENT_SETTINGS, &mut mode) == 0 {
            return 1;
        }
        let mut dev = DISPLAY_DEVICEW {
            cb: size_of::<DISPLAY_DEVICEW>() as _,
            ..Default::default()
        };
        EnumDisplayDevicesW(info.szDevice.as_ptr(), 0, &mut dev, 1);
        let (mut dpi, mut other) = (96, 96);
        GetDpiForMonitor(h, MDT_EFFECTIVE_DPI, &mut dpi, &mut other);
        let pos = mode.Anonymous1.Anonymous2;
        let name = wide(&info.szDevice);
        let id = crate::host::hash(format!("{}-{}", name, wide(&dev.DeviceID)).as_bytes())[..16]
            .to_owned();
        (*(ctx as *mut Vec<Monitor>)).push(Monitor {
            id,
            name,
            x: pos.dmPosition.x,
            y: pos.dmPosition.y,
            width: mode.dmPelsWidth,
            height: mode.dmPelsHeight,
            dpi,
            hz: mode.dmDisplayFrequency,
            rotation: pos.dmDisplayOrientation * 90,
            primary: info.monitorInfo.dwFlags & 1 != 0,
        });
    }
    1
}
pub fn monitors() -> Vec<Monitor> {
    let mut out = Vec::<Monitor>::new();
    unsafe {
        let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        EnumDisplayMonitors(null_mut(), null(), Some(collect), &mut out as *mut _ as _);
        SetThreadDpiAwarenessContext(old);
    }
    out.sort_by_key(|m| (!m.primary, m.name.clone()));
    out
}

pub fn capture(m: &Monitor, width: u16, q: u8) -> Result<Vec<u8>> {
    ensure!(unlocked() && monitors().contains(m) && m.width > 0 && m.height > 0);
    let scale = (width as f64 / m.width as f64)
        .min(2160. / m.height as f64)
        .min(1.);
    let w = (m.width as f64 * scale).round().max(1.) as i32;
    let h = (m.height as f64 * scale).round().max(1.) as i32;
    let mut jpeg = vec![];
    // The capture thread owns every GDI handle. Restore the selected bitmap before deletion.
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let src = GetDC(null_mut());
        ensure!(!src.is_null());
        let dst = CreateCompatibleDC(src);
        let mut info = BITMAPINFO::default();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as _,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        };
        let mut bits = null_mut();
        let bitmap = CreateDIBSection(src, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        let result = (|| -> Result<()> {
            ensure!(!dst.is_null() && !bitmap.is_null() && !bits.is_null());
            let old = SelectObject(dst, bitmap);
            ensure!(!old.is_null());
            SetStretchBltMode(dst, COLORONCOLOR);
            let ok = StretchBlt(
                dst,
                0,
                0,
                w,
                h,
                src,
                m.x,
                m.y,
                m.width as _,
                m.height as _,
                SRCCOPY,
            );
            let mut cursor = CURSORINFO {
                cbSize: size_of::<CURSORINFO>() as _,
                ..Default::default()
            };
            if GetCursorInfo(&mut cursor) != 0 && cursor.flags == CURSOR_SHOWING {
                let size = (32. * scale).max(10.) as i32;
                DrawIconEx(
                    dst,
                    ((cursor.ptScreenPos.x - m.x) as f64 * scale) as _,
                    ((cursor.ptScreenPos.y - m.y) as f64 * scale) as _,
                    cursor.hCursor,
                    size,
                    size,
                    0,
                    null_mut(),
                    DI_NORMAL,
                );
            }
            GdiFlush();
            SelectObject(dst, old);
            ensure!(ok != 0 && unlocked() && monitors().contains(m));
            let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize);
            jpeg_encoder::Encoder::new(&mut jpeg, q).encode(
                pixels,
                w as _,
                h as _,
                jpeg_encoder::ColorType::Bgra,
            )?;
            ensure!(jpeg.len() < 2_800_000);
            Ok(())
        })();
        DeleteObject(bitmap);
        DeleteDC(dst);
        ReleaseDC(null_mut(), src);
        result?;
    }
    Ok(jpeg)
}

pub struct Native;
fn send(events: &[INPUT]) -> Result<()> {
    ensure!(
        unsafe {
            SendInput(
                events.len() as u32,
                events.as_ptr(),
                size_of::<INPUT>() as _,
            )
        } == events.len() as u32
    );
    Ok(())
}
fn mouse(flags: u32, data: u32, x: i32, y: i32) -> Result<()> {
    send(&[INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: x,
                dy: y,
                mouseData: data,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }])
}
fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
impl Input for Native {
    fn switch(&mut self, button: Switch, down: bool) -> Result<()> {
        match button {
            Switch::Mouse(i) => {
                let (a, b, data) = match i {
                    0 => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, 0),
                    1 => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, 0),
                    2 => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, 0),
                    _ => (MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, (i - 2) as u32),
                };
                mouse(if down { a } else { b }, data, 0, 0)
            }
            Switch::Key(v) => {
                let extra = if matches!(v,33..=40|45|46|91|173..=179) {
                    KEYEVENTF_EXTENDEDKEY
                } else {
                    0
                };
                send(&[key(v, 0, extra | if down { 0 } else { KEYEVENTF_KEYUP })])
            }
        }
    }
    fn motion(&mut self, x: i32, y: i32, absolute: bool) -> Result<()> {
        if absolute {
            unsafe { ensure!(SetPhysicalCursorPos(x, y) != 0) }
            Ok(())
        } else {
            mouse(MOUSEEVENTF_MOVE, 0, x, y)
        }
    }
    fn wheel(&mut self, x: i16, y: i16) -> Result<()> {
        if x != 0 {
            mouse(MOUSEEVENTF_HWHEEL, x as u32, 0, 0)?
        }
        if y != 0 {
            mouse(MOUSEEVENTF_WHEEL, y as u32, 0, 0)?
        }
        Ok(())
    }
    fn text(&mut self, value: &str) -> Result<()> {
        let events: Vec<_> = value
            .encode_utf16()
            .flat_map(|u| {
                [
                    key(0, u, KEYEVENTF_UNICODE),
                    key(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                ]
            })
            .collect();
        if !events.is_empty() {
            send(&events)?
        }
        Ok(())
    }
    fn volume(&mut self, level: u8) -> Result<()> {
        use windows::Win32::{
            Media::Audio::{Endpoints::IAudioEndpointVolume, *},
            System::Com::*,
        };
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let result = (|| -> Result<()> {
                let e: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let v: IAudioEndpointVolume = e
                    .GetDefaultAudioEndpoint(eRender, eMultimedia)?
                    .Activate(CLSCTX_ALL, None)?;
                v.SetMasterVolumeLevelScalar(level as f32 / 100., null())?;
                Ok(())
            })();
            CoUninitialize();
            result
        }
    }
}
