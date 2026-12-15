// Installing: copy the .exe to %LOCALAPPDATA%\CaptionsPiP, write the native
// messaging manifest next to it, and point the browser at it with a per-user
// registry key (no admin rights needed). Firefox and Zen both read
// HKCU\Software\Mozilla\NativeMessagingHosts.
//
// Portable mode (the .exe's name contains "portable", or a portable.txt sits next
// to it): nothing is copied. The app runs from its own folder and keeps its files
// there; only the registry key is written, because that is the one way a browser
// on Windows can find a native app.

use std::path::PathBuf;

#[cfg(windows)]
pub const HOST_NAME: &str = "captions_pip";
#[cfg(windows)]
const LOADER_DLL: &str = "WebView2Loader.dll";
#[cfg(windows)]
pub const EXTENSION_ID: &str = "{6f929630-0afc-49fc-b257-5ed3e4ade00c}";

/// The folder of the running .exe, if it is a portable copy.
pub fn portable_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    let named = exe.file_name()?.to_string_lossy().to_lowercase().contains("portable");
    (named || dir.join("portable.txt").exists()).then_some(dir)
}

/// Where the app keeps its files: its own folder when portable, else %LOCALAPPDATA%\CaptionsPiP.
pub fn data_dir() -> Option<PathBuf> {
    portable_dir().or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("CaptionsPiP")))
}

#[cfg(windows)]
const REG_PATH: &str = r"Software\Mozilla\NativeMessagingHosts\captions_pip";

#[cfg(windows)]
pub fn run(uninstall: bool) {
    let result = if uninstall { remove() } else { install() };
    match result {
        Ok(text) => message(&text, false),
        Err(e) => message(&format!("Something went wrong:\n\n{e}"), true),
    }
}

#[cfg(not(windows))]
pub fn run(_uninstall: bool) {
    eprintln!("Captions PiP: installing is only supported on Windows.");
}

#[cfg(windows)]
fn install() -> std::io::Result<String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let portable = portable_dir().is_some();
    let dir = data_dir().ok_or_else(|| std::io::Error::other("LOCALAPPDATA is not set"))?;
    std::fs::create_dir_all(&dir)?;
    let current = std::env::current_exe()?;
    let target = if portable { current.clone() } else { dir.join("CaptionsPiP.exe") };
    if !portable && !same_file(&current, &target) {
        let busy = |e: std::io::Error| {
            std::io::Error::other(format!("Couldn't copy the app to {} ({e}).\nIf the captions window is open, close it and try again.", dir.display()))
        };
        std::fs::copy(&current, &target).map_err(busy)?;
        // Builds made with MinGW load WebView2Loader.dll, which has to sit next to the .exe.
        // (The official builds use MSVC, which links the loader into the .exe itself.)
        if cfg!(target_env = "gnu") {
            let dll = current.with_file_name(LOADER_DLL);
            if !dll.exists() {
                return Err(std::io::Error::other(format!("{LOADER_DLL} must be in the same folder as CaptionsPiP.exe. Unzip both files, then run it again.")));
            }
            std::fs::copy(&dll, dir.join(LOADER_DLL)).map_err(busy)?;
        }
    }
    let manifest = serde_json::json!({
        "name": HOST_NAME,
        "description": "Captions PiP desktop window",
        "path": target.to_string_lossy(),
        "type": "stdio",
        "allowed_extensions": [EXTENSION_ID],
    });
    let manifest_path = dir.join("captions_pip.json");
    std::fs::write(&manifest_path, serde_json::to_string_pretty(&manifest).unwrap())?;
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(REG_PATH)?;
    key.set_value("", &manifest_path.to_string_lossy().to_string())?;
    if portable {
        return Ok(format!(
            "Captions PiP {} (portable) is ready.\n\nPlay a YouTube video in Firefox or Zen and the captions window will open.\n\nIt runs from: {}\nIf you move or rename it, double-click it again.",
            env!("CARGO_PKG_VERSION"),
            target.display()
        ));
    }
    Ok(format!(
        "Captions PiP {} is installed.\n\nPlay a YouTube video in Firefox or Zen and the captions window will open.\n\nInstalled to: {}\nYou can delete the file you just ran.",
        env!("CARGO_PKG_VERSION"),
        dir.display()
    ))
}

#[cfg(windows)]
fn remove() -> std::io::Result<String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(REG_PATH);
    if let Some(dir) = data_dir() {
        let _ = std::fs::remove_file(dir.join("captions_pip.json"));
        let _ = std::fs::remove_file(dir.join("window.txt"));
        // The running .exe can't delete itself; it is removed if it isn't this one.
        // A portable copy is left alone: delete it yourself.
        let target = dir.join("CaptionsPiP.exe");
        if portable_dir().is_none() && !same_file(&std::env::current_exe()?, &target) {
            let _ = std::fs::remove_file(target);
            let _ = std::fs::remove_file(dir.join(LOADER_DLL));
        }
    }
    Ok("Captions PiP has been removed from the browser.".into())
}

#[cfg(windows)]
fn same_file(a: &std::path::Path, b: &std::path::Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

#[cfg(windows)]
fn message(text: &str, error: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_ICONINFORMATION, MB_OK};
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide("Captions PiP"));
    let icon = if error { MB_ICONERROR } else { MB_ICONINFORMATION };
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | icon) };
}
