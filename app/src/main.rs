// Captions PiP desktop window.
//
// Started by Firefox/Zen through native messaging: messages arrive on stdin and
// go out on stdout, each as a 4-byte little-endian length followed by UTF-8 JSON.
// The window is borderless, transparent and always on top, with a taskbar button
// (right-click it to close); the captions are drawn by the same renderer the
// extension uses (renderer.js), in WebView2.
//
// Double-clicking the .exe (no arguments) installs it instead: it copies itself
// to %LOCALAPPDATA%\CaptionsPiP and registers itself with the browser.
// "CaptionsPiP.exe --uninstall" removes it again.

#![cfg_attr(windows, windows_subsystem = "windows")]

mod install;

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::{Icon, ResizeDirection, WindowBuilder};
use wry::WebViewBuilder;

const SETTINGS_JS: &str = include_str!("../../settings.js");
const CAPTIONS_JS: &str = include_str!("../../captions.js");
const RENDERER_JS: &str = include_str!("../../renderer.js");
const APP_JS: &str = include_str!("app.js");
const ICON_RGBA: &[u8] = include_bytes!("../assets/icon-64.rgba");
/// Width of the settings drawer, in CSS pixels (PANEL_W in renderer.js).
const PANEL_W: f64 = 340.0;

enum UserEvent {
    FromBrowser(String),
    BrowserGone,
    Ipc(String),
    Tick, // while click-through is on: time to check where the mouse is
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // The browser passes the manifest path and the extension ID as arguments.
    let from_browser = args.iter().any(|a| a.ends_with(".json") || a.starts_with('{'));
    if !from_browser {
        install::run(args.first().map(String::as_str) == Some("--uninstall"));
        return;
    }
    run_window();
}

fn page_html() -> String {
    [
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>Captions</title></head><body><script>",
        SETTINGS_JS,
        "</script><script>",
        CAPTIONS_JS,
        "</script><script>",
        RENDERER_JS,
        "</script><script>",
        APP_JS,
        "</script></body></html>",
    ]
    .concat()
}

fn write_message(out: &Mutex<std::io::Stdout>, json: &str) {
    let mut out = out.lock().unwrap();
    let bytes = json.as_bytes();
    let _ = out.write_all(&(bytes.len() as u32).to_le_bytes());
    let _ = out.write_all(bytes);
    let _ = out.flush();
}

/// Saved window position and size (physical pixels), in window.txt in the data folder (see install::data_dir)
fn load_geometry() -> Option<(i32, i32, u32, u32)> {
    let text = std::fs::read_to_string(install::data_dir()?.join("window.txt")).ok()?;
    let v: Vec<i64> = text.split_whitespace().filter_map(|s| s.parse().ok()).collect();
    if v.len() != 4 || v[2] < 100 || v[3] < 40 {
        return None;
    }
    Some((v[0] as i32, v[1] as i32, v[2] as u32, v[3] as u32))
}

fn save_geometry(pos: PhysicalPosition<i32>, size: PhysicalSize<u32>) {
    if let Some(dir) = install::data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("window.txt"), format!("{} {} {} {}", pos.x, pos.y, size.width, size.height));
    }
}

fn run_window() {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let out = Arc::new(Mutex::new(std::io::stdout()));
    // Tell the add-on which version this is, so it can point out updates.
    write_message(&out, &format!(r#"{{"type":"hello","version":"{}","portable":{}}}"#, env!("CARGO_PKG_VERSION"), install::portable_dir().is_some()));

    // Read messages from the browser on a separate thread.
    let proxy = event_loop.create_proxy();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin().lock();
        loop {
            let mut len = [0u8; 4];
            if stdin.read_exact(&mut len).is_err() {
                break;
            }
            let mut buf = vec![0u8; u32::from_le_bytes(len) as usize];
            if stdin.read_exact(&mut buf).is_err() {
                break;
            }
            if proxy.send_event(UserEvent::FromBrowser(String::from_utf8_lossy(&buf).into_owned())).is_err() {
                return;
            }
        }
        let _ = proxy.send_event(UserEvent::BrowserGone); // the browser closed the connection
    });

    let mut builder = WindowBuilder::new()
        .with_title("Captions PiP")
        .with_window_icon(Icon::from_rgba(ICON_RGBA.to_vec(), 64, 64).ok())
        .with_decorations(false)
        .with_transparent(true)
        .with_always_on_top(true)
        .with_visible(false)
        .with_focused(false)
        .with_min_inner_size(LogicalSize::new(240.0, 60.0));
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowBuilderExtWindows;
        builder = builder
            .with_undecorated_shadow(false)
            .with_taskbar_icon(Icon::from_rgba(ICON_RGBA.to_vec(), 64, 64).ok());
    }

    // Restore the last position if it is still on a screen; otherwise bottom centre.
    let monitors: Vec<_> = event_loop.available_monitors().collect();
    let on_screen = |x: i32, y: i32| {
        monitors.iter().any(|m| {
            let (p, s) = (m.position(), m.size());
            x >= p.x - 50 && y >= p.y - 50 && x < p.x + s.width as i32 - 50 && y < p.y + s.height as i32 - 50
        })
    };
    match load_geometry() {
        Some((x, y, w, h)) if on_screen(x, y) => {
            builder = builder.with_position(PhysicalPosition::new(x, y)).with_inner_size(PhysicalSize::new(w, h));
        }
        _ => {
            builder = builder.with_inner_size(LogicalSize::new(760.0, 190.0));
            if let Some(m) = event_loop.primary_monitor() {
                let scale = m.scale_factor();
                let (w, h) = ((760.0 * scale) as i32, (190.0 * scale) as i32);
                let (p, s) = (m.position(), m.size());
                builder = builder.with_position(PhysicalPosition::new(
                    p.x + (s.width as i32 - w) / 2,
                    p.y + s.height as i32 - h - (110.0 * scale) as i32,
                ));
            }
        }
    }
    let window = builder.build(&event_loop).expect("could not create the window");

    let ipc_proxy = event_loop.create_proxy();
    let webview_builder = WebViewBuilder::new()
        .with_transparent(true)
        .with_focused(false)
        .with_accept_first_mouse(true)
        .with_devtools(cfg!(debug_assertions))
        .with_html(page_html())
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().clone()));
        });
    // Linux is only used for testing; there the web view goes inside the GTK window.
    #[cfg(target_os = "linux")]
    let webview = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        webview_builder.build_gtk(window.default_vbox().expect("no GTK container"))
    };
    #[cfg(not(target_os = "linux"))]
    let webview = webview_builder.build(&window);
    let webview = webview.expect("could not create the web view");

    let mut ready = false;
    let mut pending: Vec<String> = Vec::new();
    let mut panel_restore: Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> = None;
    let mut save_at: Option<Instant> = None;
    // Click-through: the window ignores the mouse, except over the unlock button in
    // its top-left corner. A click-through window gets no mouse events, so the
    // cursor is polled to know when it is over the window or that button.
    let mut click_through = false;
    let mut ct_level = 0u8; // 0 away, 1 near the unlock button, 2 on it
    let mut ct_over_button = false;
    // A timer thread wakes the loop while click-through is on.
    let ticking = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let ticking = ticking.clone();
        let proxy = event_loop.create_proxy();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(50));
            if ticking.load(std::sync::atomic::Ordering::Relaxed) && proxy.send_event(UserEvent::Tick).is_err() {
                return;
            }
        });
    }
    const UNLOCK_ZONE: f64 = 48.0; // CSS px from the top-left corner (the button is at 8..40)
    const UNLOCK_NEAR: f64 = 110.0; // the button shows (faintly) within this distance

    event_loop.run(move |event, _, control_flow| {
        let now = Instant::now();
        if click_through && matches!(event, Event::UserEvent(UserEvent::Tick)) {
            if let (Ok(cursor), Ok(pos)) = (window.cursor_position(), window.inner_position()) {
                let size = window.inner_size();
                let (x, y) = (cursor.x - pos.x as f64, cursor.y - pos.y as f64);
                let inside = x >= 0.0 && y >= 0.0 && x < size.width as f64 && y < size.height as f64;
                let scale = window.scale_factor();
                let zone = UNLOCK_ZONE * scale;
                let over = inside && x < zone && y < zone;
                // Distance from the button's centre (24, 24 CSS px).
                let (dx, dy) = (x - 24.0 * scale, y - 24.0 * scale);
                let near = (dx * dx + dy * dy).sqrt() < UNLOCK_NEAR * scale;
                let level = if over { 2 } else if near { 1 } else { 0 };
                    if level != ct_level {
                    ct_level = level;
                    let _ = webview.evaluate_script(&format!("window.__ctHover({level})"));
                }
                if over != ct_over_button {
                    ct_over_button = over;
                    let _ = window.set_ignore_cursor_events(!over);
                }
            }
        }
        if save_at.is_some_and(|t| t <= now) {
            if panel_restore.is_none() {
                if let Ok(pos) = window.outer_position() {
                    save_geometry(pos, window.inner_size());
                }
            }
            save_at = None;
        }
        *control_flow = match save_at {
            Some(t) => ControlFlow::WaitUntil(t),
            None => ControlFlow::Wait,
        };
        match event {
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {}
            Event::WindowEvent { event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } => {
                // Save the geometry shortly after moving/resizing stops.
                let t = Instant::now() + Duration::from_millis(600);
                save_at = Some(t);
                *control_flow = ControlFlow::WaitUntil(t);
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *control_flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::BrowserGone) => *control_flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::FromBrowser(json)) => {
                if ready {
                    let _ = webview.evaluate_script(&format!("window.__host({json})"));
                } else {
                    pending.push(json);
                }
            }
            Event::UserEvent(UserEvent::Ipc(msg)) => {
                if msg.starts_with('{') {
                    write_message(&out, &msg); // settings changes and playback controls go to the browser
                } else if msg == "ready" {
                    ready = true;
                    for json in pending.drain(..) {
                        let _ = webview.evaluate_script(&format!("window.__host({json})"));
                    }
                    window.set_visible(true);
                } else if msg == "drag" {
                    let _ = window.drag_window();
                } else if let Some(dir) = msg.strip_prefix("resize:") {
                    let dir = match dir {
                        "n" => ResizeDirection::North,
                        "s" => ResizeDirection::South,
                        "e" => ResizeDirection::East,
                        "w" => ResizeDirection::West,
                        "ne" => ResizeDirection::NorthEast,
                        "nw" => ResizeDirection::NorthWest,
                        "se" => ResizeDirection::SouthEast,
                        _ => ResizeDirection::SouthWest,
                    };
                    let _ = window.drag_resize_window(dir);
                } else if msg == "panel:open" && panel_restore.is_none() {
                    // Add the settings drawer to the left of the window, so the captions keep
                    // their size and place on screen; grow upwards too if the window is short.
                    if let Ok(pos) = window.outer_position() {
                        let size = window.inner_size();
                        let scale = window.scale_factor();
                        let drawer = (PANEL_W * scale) as u32;
                        let mut need = PhysicalSize::new(size.width + drawer, size.height.max((470.0 * scale) as u32));
                        panel_restore = Some((pos, size));
                        let mut x = pos.x - drawer as i32;
                        let mut y = pos.y - (need.height as i32 - size.height as i32);
                        if let Some(m) = window.current_monitor() {
                            let (mp, ms) = (m.position(), m.size());
                            need.width = need.width.min(ms.width);
                            need.height = need.height.min(ms.height);
                            x = x.min(mp.x + ms.width as i32 - need.width as i32).max(mp.x);
                            y = y.min(mp.y + ms.height as i32 - need.height as i32).max(mp.y);
                        }
                        window.set_outer_position(PhysicalPosition::new(x, y));
                        window.set_inner_size(need);
                    }
                } else if msg == "panel:close" {
                    if let Some((pos, size)) = panel_restore.take() {
                        window.set_inner_size(size);
                        window.set_outer_position(pos);
                    }
                } else if let Some(title) = msg.strip_prefix("title:") {
                    // Shown on the taskbar button.
                    let title = title.trim();
                    window.set_title(&if title.is_empty() { "Captions PiP".to_string() } else { format!("{title} – Captions PiP") });
                } else if let Some(on) = msg.strip_prefix("clickthrough:") {
                    click_through = on == "1";
                    ct_level = 0;
                    ct_over_button = false;
                    let _ = window.set_ignore_cursor_events(click_through);
                    ticking.store(click_through, std::sync::atomic::Ordering::Relaxed);
                } else if msg == "quit" {
                    *control_flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}
