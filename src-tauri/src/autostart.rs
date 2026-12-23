#[cfg(windows)]
use crate::config::save_config_to_disk;
use crate::config::AppConfig;
use tauri::AppHandle;

#[cfg(windows)]
mod win_impl {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_READ,
        KEY_SET_VALUE, REG_BINARY, REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const STARTUP_APPROVED_SUBKEY: &str =
        "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
    const VALUE_NAME: &str = "Cherry Selection Lite";

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn expected_run_command() -> Result<String, String> {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to resolve current executable path: {e}"))?;
        let raw = exe.to_string_lossy();
        let clean = raw.strip_prefix("\\\\?\\").unwrap_or(&raw);
        Ok(format!("\"{}\" --minimized", clean))
    }

    pub fn read_hkcu_run_value() -> Option<String> {
        unsafe {
            let subkey = to_wide(RUN_SUBKEY);
            let mut hkey = HKEY::default();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return None;
            }

            let val_name = to_wide(VALUE_NAME);
            let mut val_type = REG_VALUE_TYPE::default();
            let mut buf = vec![0u8; 2048];
            let mut buf_len = buf.len() as u32;
            let status = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut val_type),
                Some(buf.as_mut_ptr()),
                Some(&mut buf_len),
            );
            let _ = RegCloseKey(hkey);

            if status.is_err() || val_type != REG_SZ || buf_len < 2 {
                return None;
            }

            let u16_len = (buf_len as usize) / 2;
            let slice = std::slice::from_raw_parts(buf.as_ptr() as *const u16, u16_len);
            let decoded = String::from_utf16_lossy(slice)
                .trim_matches('\0')
                .trim()
                .to_string();
            if decoded.is_empty() {
                None
            } else {
                Some(decoded)
            }
        }
    }

    pub fn is_startup_approved_disabled() -> bool {
        unsafe {
            let subkey = to_wide(STARTUP_APPROVED_SUBKEY);
            let mut hkey = HKEY::default();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return false;
            }

            let val_name = to_wide(VALUE_NAME);
            let mut val_type = REG_VALUE_TYPE::default();
            let mut buf = [0u8; 64];
            let mut buf_len = buf.len() as u32;
            let status = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut val_type),
                Some(buf.as_mut_ptr()),
                Some(&mut buf_len),
            );
            let _ = RegCloseKey(hkey);

            if status.is_err() || val_type != REG_BINARY || buf_len < 1 {
                return false;
            }

            // Windows StartupApproved uses odd status byte (e.g. 0x03 / 0x07) for disabled
            (buf[0] & 1) == 1
        }
    }

    fn clear_startup_approved_disabled() {
        if !is_startup_approved_disabled() {
            return;
        }
        unsafe {
            let subkey = to_wide(STARTUP_APPROVED_SUBKEY);
            let mut hkey = HKEY::default();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_SET_VALUE,
                &mut hkey,
            )
            .is_err()
            {
                return;
            }

            let val_name = to_wide(VALUE_NAME);
            let enabled_blob: [u8; 12] = [0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            let _ = RegSetValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                0,
                REG_BINARY,
                Some(&enabled_blob),
            );
            let _ = RegCloseKey(hkey);
        }
    }

    fn delete_run_value(root: HKEY) -> Result<(), String> {
        unsafe {
            let subkey = to_wide(RUN_SUBKEY);
            let mut hkey = HKEY::default();
            let open_err = RegOpenKeyExW(root, PCWSTR(subkey.as_ptr()), 0, KEY_SET_VALUE, &mut hkey);
            if open_err == ERROR_FILE_NOT_FOUND {
                return Ok(());
            }
            open_err
                .ok()
                .map_err(|e| format!("Failed to open startup registry key: {e}"))?;

            let val_name = to_wide(VALUE_NAME);
            let del_err = RegDeleteValueW(hkey, PCWSTR(val_name.as_ptr()));
            let _ = RegCloseKey(hkey);
            if del_err == ERROR_FILE_NOT_FOUND {
                return Ok(());
            }
            del_err
                .ok()
                .map_err(|e| format!("Failed to remove startup registry value: {e}"))
        }
    }

    pub fn is_effectively_enabled() -> bool {
        let Ok(expected) = expected_run_command() else {
            return false;
        };
        let Some(actual) = read_hkcu_run_value() else {
            return false;
        };
        actual.eq_ignore_ascii_case(expected.trim()) && !is_startup_approved_disabled()
    }

    pub fn set_enabled(enabled: bool, force_approve: bool) -> Result<(), String> {
        if enabled {
            let cmd = expected_run_command()?;
            let subkey = to_wide(RUN_SUBKEY);
            let val_name = to_wide(VALUE_NAME);
            let cmd_w = to_wide(&cmd);

            unsafe {
                let mut hkey = HKEY::default();
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    PCWSTR(subkey.as_ptr()),
                    0,
                    PCWSTR::null(),
                    REG_OPTION_NON_VOLATILE,
                    KEY_SET_VALUE | KEY_QUERY_VALUE,
                    None,
                    &mut hkey,
                    None,
                )
                .ok()
                .map_err(|e| format!("Failed to open HKCU Run registry key: {e}"))?;

                let bytes = std::slice::from_raw_parts(cmd_w.as_ptr() as *const u8, cmd_w.len() * 2);
                let write_res = RegSetValueExW(hkey, PCWSTR(val_name.as_ptr()), 0, REG_SZ, Some(bytes));
                let _ = RegCloseKey(hkey);
                write_res
                    .ok()
                    .map_err(|e| format!("Failed to write HKCU Run registry value: {e}"))?;
            }

            if force_approve {
                clear_startup_approved_disabled();
            }

            // Clean up any stale HKLM entry from earlier elevated runs
            let _ = delete_run_value(HKEY_LOCAL_MACHINE);

            if !is_effectively_enabled() {
                return Err("Autostart registry entry could not be verified".to_string());
            }
            Ok(())
        } else {
            delete_run_value(HKEY_CURRENT_USER)?;
            let _ = delete_run_value(HKEY_LOCAL_MACHINE);
            Ok(())
        }
    }
}

pub fn is_effectively_enabled(app: &AppHandle) -> bool {
    #[cfg(windows)]
    {
        let _ = app;
        win_impl::is_effectively_enabled()
    }
    #[cfg(not(windows))]
    {
        use tauri_plugin_autostart::ManagerExt;
        app.autolaunch().is_enabled().unwrap_or(false)
    }
}

pub fn set_enabled(app: &AppHandle, enabled: bool, force_approve: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = app;
        win_impl::set_enabled(enabled, force_approve)
    }
    #[cfg(not(windows))]
    {
        use tauri_plugin_autostart::ManagerExt;
        let _ = force_approve;
        let manager = app.autolaunch();
        if enabled {
            manager
                .enable()
                .map_err(|e| format!("Failed to enable autostart: {e}"))
        } else {
            manager
                .disable()
                .map_err(|e| format!("Failed to disable autostart: {e}"))
        }
    }
}

pub fn reconcile_on_startup(app: &AppHandle, config: &mut AppConfig) {
    if !config.general.autostart {
        return;
    }

    #[cfg(windows)]
    {
        let has_run = win_impl::read_hkcu_run_value().is_some();
        let approved_disabled = win_impl::is_startup_approved_disabled();
        if has_run && approved_disabled {
            // Respect explicit Task Manager / Windows Settings disable
            config.general.autostart = false;
            let _ = save_config_to_disk(app, config);
            return;
        }

        if !win_impl::is_effectively_enabled() && win_impl::set_enabled(true, false).is_err() {
            config.general.autostart = false;
        }
    }

    #[cfg(not(windows))]
    {
        if !is_effectively_enabled(app) {
            let _ = set_enabled(app, true, false);
        }
    }
}
