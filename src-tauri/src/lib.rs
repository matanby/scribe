//! Scribe's native side: windows, menus, the notes folder on disk, and the bridge the
//! page uses to reach them. The page itself never touches the file system.

mod commands;
mod history;
mod menu;
mod migrate;
mod notes;
mod paths;
mod shortcuts;
mod watch;

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use std::time::Duration;
#[cfg(target_os = "macos")]
use tauri::utils::config::WindowEffectsConfig;
#[cfg(target_os = "macos")]
use tauri::window::EffectState;
use tauri::window::Effect;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const ZOOM_STEPS: [f64; 9] = [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5];
pub const MIN_ZOOM: f64 = 0.7;
pub const MAX_ZOOM: f64 = 1.5;
pub const CAPTURE_LABEL: &str = "capture";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Library,
    Document,
    Capture,
}

pub struct WinState {
    pub kind: Kind,
    pub root: PathBuf,
    pub document: Option<PathBuf>,
    watcher: Option<notify::RecommendedWatcher>,
    save_generation: u64,
}

/// A context menu that is open, waiting for the person to pick an item.
pub struct Popup {
    pub id: u64,
    pub actions: Vec<Value>,
    pub reply: Sender<Value>,
}

pub struct Scribe {
    pub windows: Mutex<HashMap<String, WinState>>,
    pub zoom: Mutex<Option<f64>>,
    pub capture_root: Mutex<PathBuf>,
    pub capture_saving: AtomicBool,
    pub shortcut: Mutex<shortcuts::ShortcutSetting>,
    pub popup: Mutex<Option<Popup>>,
    pub counter: AtomicU64,
    opened_files: AtomicBool,
}

pub fn state(app: &AppHandle) -> &Scribe {
    app.state::<Scribe>().inner()
}

// ---------------------------------------------------------------------------
// Window roots

pub fn window_root(app: &AppHandle, label: &str) -> PathBuf {
    state(app).windows.lock().unwrap().get(label).map(|w| w.root.clone()).unwrap_or_else(paths::load_saved_root)
}

pub fn window_document(app: &AppHandle, label: &str) -> Option<PathBuf> {
    state(app).windows.lock().unwrap().get(label).and_then(|w| w.document.clone())
}

pub fn window_kind(app: &AppHandle, label: &str) -> Option<Kind> {
    state(app).windows.lock().unwrap().get(label).map(|w| w.kind)
}

/// Every folder an open window shows, plus the saved one: attachments are served only from these.
pub fn known_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = state(app).windows.lock().unwrap().values().map(|w| w.root.clone()).collect();
    roots.push(paths::load_saved_root());
    roots
}

/// Points a window at a notes folder (or one file in it) and restarts its watcher.
pub fn set_window_root(app: &AppHandle, label: &str, root: PathBuf, document: Option<PathBuf>, persist: bool) {
    if !root.exists() {
        return;
    }
    if persist {
        paths::save_saved_root(&root);
    }
    let watcher = watch::start(app.clone(), label.to_string(), root.clone(), document.clone());
    let mut windows = state(app).windows.lock().unwrap();
    if let Some(win) = windows.get_mut(label) {
        win.kind = if document.is_some() { Kind::Document } else if win.kind == Kind::Capture { Kind::Capture } else { Kind::Library };
        win.root = root;
        win.document = document;
        win.watcher = watcher;
    }
}

/// After a rename, a single-file window follows its file.
pub fn track_document(app: &AppHandle, label: &str, file: &Path) {
    let Some(_) = window_document(app, label) else { return };
    let root = window_root(app, label);
    set_window_root(app, label, root, Some(file.to_path_buf()), false);
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.set_title(&file_name(file));
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn broadcast_changed(app: &AppHandle, root: &Path, changed: &[String], structural: bool) {
    let labels: Vec<String> = state(app).windows.lock().unwrap().iter().filter(|(_, w)| w.root == root).map(|(l, _)| l.clone()).collect();
    for label in labels {
        let _ = app.emit_to(label.as_str(), "notes:changed", json!({ "changedPaths": changed, "structural": structural }));
    }
}

// ---------------------------------------------------------------------------
// Zoom, shared by every window

fn window_state_path(document: bool) -> PathBuf {
    paths::data_dir().join(if document { "scribe-document-window-state.json" } else { "scribe-window-state.json" })
}

pub fn normalize_zoom(value: f64) -> f64 {
    if !value.is_finite() {
        return 1.0;
    }
    (value.clamp(MIN_ZOOM, MAX_ZOOM) * 100.0).round() / 100.0
}

pub fn step_zoom(current: f64, up: bool) -> f64 {
    let current = normalize_zoom(current);
    if up {
        ZOOM_STEPS.iter().copied().find(|s| *s > current + 0.001).unwrap_or(MAX_ZOOM)
    } else {
        ZOOM_STEPS.iter().rev().copied().find(|s| *s < current - 0.001).unwrap_or(MIN_ZOOM)
    }
}

pub fn current_zoom(app: &AppHandle) -> f64 {
    let mut zoom = state(app).zoom.lock().unwrap();
    *zoom.get_or_insert_with(|| {
        [false, true]
            .iter()
            .find_map(|d| paths::read_json(&window_state_path(*d)).and_then(|v| v["zoomFactor"].as_f64()))
            .map(normalize_zoom)
            .unwrap_or(1.0)
    })
}

pub fn set_zoom(app: &AppHandle, factor: f64) -> f64 {
    let next = normalize_zoom(factor);
    *state(app).zoom.lock().unwrap() = Some(next);
    for document in [false, true] {
        let path = window_state_path(document);
        let mut saved = paths::read_json(&path).unwrap_or_else(|| json!({ "width": if document { 980 } else { 1240 }, "height": 820 }));
        saved["zoomFactor"] = json!(next);
        let _ = paths::write_json(&path, &saved);
    }
    for win in app.webview_windows().values() {
        let _ = win.set_zoom(next);
        let _ = win.emit_to(win.label(), "zoom:changed", next);
    }
    refresh_menu(app);
    next
}

// ---------------------------------------------------------------------------
// Windows

struct Placement {
    x: Option<f64>,
    y: Option<f64>,
    width: f64,
    height: f64,
    maximized: bool,
}

fn monitors(app: &AppHandle) -> Vec<(f64, f64, f64, f64)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let scale = m.scale_factor();
            let area = m.work_area();
            (area.position.x as f64 / scale, area.position.y as f64 / scale, area.size.width as f64 / scale, area.size.height as f64 / scale)
        })
        .collect()
}

fn load_placement(app: &AppHandle, document: bool) -> Placement {
    let (min_w, min_h) = if document { (620.0, 520.0) } else { (860.0, 520.0) };
    let default = Placement { x: None, y: None, width: if document { 980.0 } else { 1240.0 }, height: 820.0, maximized: false };
    let Some(data) = paths::read_json(&window_state_path(document)) else { return default };
    let (Some(width), Some(height)) = (data["width"].as_f64(), data["height"].as_f64()) else { return default };
    let maximized = data["isMaximized"].as_bool().unwrap_or(false);
    let mut placement = Placement { x: None, y: None, width: width.max(min_w), height: height.max(min_h), maximized };
    if let (Some(x), Some(y)) = (data["x"].as_f64(), data["y"].as_f64()) {
        let screens = monitors(app);
        if let Some(&(ax, ay, aw, ah)) = screens.iter().find(|(ax, ay, aw, ah)| x >= ax - 100.0 && x <= ax + aw - 100.0 && y >= ay - 50.0 && y <= ay + ah - 50.0) {
            placement.width = placement.width.min(aw);
            placement.height = placement.height.min(ah);
            placement.x = Some(x.max(ax).min(ax + aw - placement.width));
            placement.y = Some(y.max(ay).min(ay + ah - placement.height));
        }
    }
    placement
}

fn persist_placement(win: &WebviewWindow, document: bool) {
    if win.is_fullscreen().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
        return;
    }
    let path = window_state_path(document);
    let mut saved = paths::read_json(&path).unwrap_or_else(|| json!({}));
    let maximized = win.is_maximized().unwrap_or(false);
    saved["isMaximized"] = json!(maximized);
    if !maximized {
        let scale = win.scale_factor().unwrap_or(1.0);
        if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
            saved["x"] = json!((pos.x as f64 / scale).round());
            saved["y"] = json!((pos.y as f64 / scale).round());
            saved["width"] = json!((size.width as f64 / scale).round());
            saved["height"] = json!((size.height as f64 / scale).round());
        }
    }
    saved["zoomFactor"] = json!(current_zoom(win.app_handle()));
    let _ = paths::write_json(&path, &saved);
}

#[cfg(target_os = "macos")]
fn traffic_light_position(zoom: f64) -> tauri::LogicalPosition<f64> {
    tauri::LogicalPosition::new(18.0, (27.0 * zoom - 9.0).round().max(10.0))
}

fn query_url(query: &str) -> WebviewUrl {
    WebviewUrl::App(if query.is_empty() { "index.html".into() } else { format!("index.html?{query}").into() })
}

fn is_external(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto") && url.host_str() != Some("localhost") && url.host_str() != Some("tauri.localhost")
}

fn open_external(app: &AppHandle, url: &str) {
    use tauri_plugin_opener::OpenerExt;
    let _ = app.opener().open_url(url, None::<&str>);
}

fn base_builder<'a>(app: &'a AppHandle, label: &'a str, query: &str, effect: Effect) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let nav_app = app.clone();
    let new_window_app = app.clone();
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut builder = WebviewWindowBuilder::new(app, label, query_url(query))
        .title("Scribe")
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            if is_external(url) {
                open_external(&nav_app, url.as_str());
                return false;
            }
            true
        })
        .on_new_window(move |url, _features| {
            if is_external(&url) {
                open_external(&new_window_app, url.as_str());
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .initialization_script(migrate::init_script());
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .transparent(true)
            .effects(WindowEffectsConfig { effects: vec![effect], state: Some(EffectState::FollowsWindowActiveState), radius: None, color: None, interactive: false });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = effect;
    builder
}

/// WebKit treats a window that other windows fully cover as hidden: it stops painting
/// the page and, after a while, throws away what it drew. Switching back then shows the
/// bare (gray, translucent) window until the page paints again. Turning off WebKit's
/// occlusion detection keeps a covered window's page drawn and ready. Minimized windows
/// and a hidden app are still treated as hidden, so background work stays throttled there.
#[cfg(target_os = "macos")]
fn keep_painted_when_covered(win: &WebviewWindow) {
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{msg_send, sel};
    let _ = win.with_webview(|webview| unsafe {
        let view = webview.inner() as *mut AnyObject;
        let Some(view) = view.as_ref() else { return };
        let setter = sel!(_setWindowOcclusionDetectionEnabled:);
        let supported: Bool = msg_send![view, respondsToSelector: setter];
        if supported.as_bool() {
            let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: Bool::NO];
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn keep_painted_when_covered(_win: &WebviewWindow) {}

fn register_window(app: &AppHandle, win: &WebviewWindow, kind: Kind, root: PathBuf, document: Option<PathBuf>) {
    let label = win.label().to_string();
    state(app).windows.lock().unwrap().insert(label.clone(), WinState { kind, root: root.clone(), document: document.clone(), watcher: None, save_generation: 0 });
    if kind != Kind::Capture {
        set_window_root(app, &label, root, document, false);
    }
    let _ = win.set_zoom(current_zoom(app));
    keep_painted_when_covered(win);
    let handle = app.clone();
    win.on_window_event(move |event| on_window_event(&handle, &label, event));
}

fn on_window_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    let Some(kind) = window_kind(app, label) else { return };
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) if kind != Kind::Capture => {
            let generation = {
                let mut windows = state(app).windows.lock().unwrap();
                let Some(win) = windows.get_mut(label) else { return };
                win.save_generation += 1;
                win.save_generation
            };
            let app = app.clone();
            let label = label.to_string();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(250));
                let current = state(&app).windows.lock().unwrap().get(&label).map(|w| w.save_generation);
                if current == Some(generation) {
                    if let Some(win) = app.get_webview_window(&label) {
                        persist_placement(&win, kind == Kind::Document);
                    }
                }
            });
        }
        WindowEvent::CloseRequested { .. } => {
            if let Some(win) = app.get_webview_window(label) {
                if kind == Kind::Capture {
                    save_capture_bounds(&win);
                } else {
                    persist_placement(&win, kind == Kind::Document);
                }
            }
        }
        WindowEvent::Destroyed => {
            state(app).windows.lock().unwrap().remove(label);
        }
        WindowEvent::Focused(true) => refresh_menu(app),
        _ => {}
    }
}

pub fn create_window(app: &AppHandle, root: Option<PathBuf>, query: &str, document: Option<PathBuf>) -> tauri::Result<WebviewWindow> {
    let is_document = document.is_some();
    let placement = load_placement(app, is_document);
    let kind = if is_document { Kind::Document } else { Kind::Library };
    let similar = state(app).windows.lock().unwrap().values().filter(|w| w.kind == kind).count();
    let cascade = ((similar * 25) % 150) as f64;
    let id = state(app).counter.fetch_add(1, Ordering::SeqCst);
    let label = format!("{}-{id}", if is_document { "document" } else { "library" });
    let query = if is_document { "document=1" } else { query };
    let mut builder = base_builder(app, &label, query, Effect::Sidebar)
        .inner_size(placement.width, placement.height)
        .min_inner_size(if is_document { 620.0 } else { 860.0 }, 520.0);
    #[cfg(target_os = "macos")]
    {
        builder = builder.traffic_light_position(traffic_light_position(current_zoom(app)));
    }
    if let (Some(x), Some(y)) = (placement.x, placement.y) {
        builder = builder.position(x + cascade, y + cascade);
    } else {
        builder = builder.center();
    }
    if let Some(file) = &document {
        builder = builder.title(file_name(file));
    }
    let win = builder.build()?;
    if placement.maximized && (is_document || similar == 0) {
        let _ = win.maximize();
    }
    let root = root.unwrap_or_else(paths::load_saved_root);
    let _ = std::fs::create_dir_all(&root);
    register_window(app, &win, kind, root, document);
    refresh_menu(app);
    Ok(win)
}

pub fn focus(win: &WebviewWindow) {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

pub fn open_library(app: &AppHandle) {
    let root = paths::load_saved_root();
    let existing = state(app).windows.lock().unwrap().iter().find(|(_, w)| w.kind == Kind::Library && w.root == root).map(|(l, _)| l.clone());
    match existing.and_then(|l| app.get_webview_window(&l)) {
        Some(win) => focus(&win),
        None => {
            let _ = create_window(app, Some(root), "", None);
        }
    }
}

pub fn show_error(app: &AppHandle, title: &str, detail: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    app.dialog().message(detail).title(title).kind(MessageDialogKind::Error).show(|_| {});
}

pub fn open_markdown_file(app: &AppHandle, file: &Path) {
    let result = (|| -> Result<(), String> {
        let lower = file.to_string_lossy().to_lowercase();
        if !(lower.ends_with(".md") || lower.ends_with(".markdown")) {
            return Err("Choose a Markdown (.md or .markdown) file.".into());
        }
        let resolved = std::fs::canonicalize(file).map_err(|_| "The file is unavailable.".to_string())?;
        if !resolved.is_file() {
            return Err("This is not a file.".into());
        }
        std::fs::File::open(&resolved).map_err(|e| e.to_string())?;
        let existing = state(app).windows.lock().unwrap().iter().find(|(_, w)| w.document.as_deref() == Some(resolved.as_path())).map(|(l, _)| l.clone());
        if let Some(win) = existing.and_then(|l| app.get_webview_window(&l)) {
            focus(&win);
            return Ok(());
        }
        let parent = resolved.parent().map(Path::to_path_buf);
        create_window(app, parent, "", Some(resolved)).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(message) = result {
        show_error(app, "Could not open Markdown file", &message);
    }
}

// ---------------------------------------------------------------------------
// Quick Capture

fn capture_bounds_path() -> PathBuf {
    paths::data_dir().join("scribe-capture-bounds.json")
}

fn save_capture_bounds(win: &WebviewWindow) {
    let scale = win.scale_factor().unwrap_or(1.0);
    if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
        let _ = paths::write_json(
            &capture_bounds_path(),
            &json!({ "x": (pos.x as f64 / scale).round(), "y": (pos.y as f64 / scale).round(), "width": (size.width as f64 / scale).round(), "height": (size.height as f64 / scale).round() }),
        );
    }
}

pub fn open_capture(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(CAPTURE_LABEL) {
        focus(&win);
        return;
    }
    let focused = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)).map(|w| w.label().to_string());
    let root = focused
        .filter(|l| window_kind(app, l) == Some(Kind::Library))
        .map(|l| window_root(app, &l))
        .unwrap_or_else(paths::load_saved_root);
    *state(app).capture_root.lock().unwrap() = root.clone();
    let mut builder = base_builder(app, CAPTURE_LABEL, "capture=1", Effect::UnderWindowBackground)
        .title("Quick Capture")
        .inner_size(520.0, 410.0)
        .min_inner_size(380.0, 300.0);
    let saved = paths::read_json(&capture_bounds_path());
    match saved.as_ref().and_then(|s| Some((s["x"].as_f64()?, s["y"].as_f64()?, s["width"].as_f64()?, s["height"].as_f64()?))) {
        Some((x, y, w, h)) => {
            let screens = monitors(app);
            let area = screens.iter().find(|(ax, ay, aw, ah)| x >= *ax && x < ax + aw && y >= *ay && y < ay + ah).or(screens.first()).copied();
            if let Some((ax, ay, aw, ah)) = area {
                let w = w.max(380.0).min(aw);
                let h = h.max(300.0).min(ah);
                builder = builder.inner_size(w, h).position(x.max(ax).min(ax + aw - w), y.max(ay).min(ay + ah - h));
            }
        }
        None => builder = builder.center(),
    }
    match builder.build() {
        Ok(win) => register_window(app, &win, Kind::Capture, root, None),
        Err(e) => show_error(app, "Could not open Quick Capture", &e.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Menu

pub fn focused_window(app: &AppHandle) -> Option<WebviewWindow> {
    let windows = app.webview_windows();
    windows
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .cloned()
        .or_else(|| windows.values().find(|w| window_kind(app, w.label()) == Some(Kind::Library)).cloned())
        .or_else(|| windows.values().next().cloned())
}

pub fn refresh_menu(app: &AppHandle) {
    let document_mode = focused_window(app).map(|w| window_kind(app, w.label()) == Some(Kind::Document)).unwrap_or(false);
    let capture_accelerator = shortcuts::accelerator(&state(app).shortcut.lock().unwrap().config);
    let options = menu::MenuOptions { document_mode, zoom: current_zoom(app), capture_accelerator };
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        if let Ok(menu) = menu::build(&app, &options) {
            let _ = app.set_menu(menu);
        }
    });
}

fn send_to_focused(app: &AppHandle, channel: &str) {
    if let Some(win) = focused_window(app) {
        let _ = win.emit_to(win.label(), channel, ());
    }
}

fn run_edit_command(app: &AppHandle, command: &str) {
    let Some(win) = focused_window(app) else { return };
    let _ = win.eval(format!(
        "(typeof window.__scribeEditCommand === 'function' && window.__scribeEditCommand('{command}')) || document.execCommand('{command}')"
    ));
}

fn show_window_with(app: &AppHandle, channel: &str, query: &str) {
    let library = focused_window(app).filter(|w| w.label() != CAPTURE_LABEL);
    match library {
        Some(win) => {
            focus(&win);
            let _ = win.emit_to(win.label(), channel, ());
        }
        None => {
            let _ = create_window(app, None, query, None);
        }
    }
}

fn on_menu_event(app: &AppHandle, id: &str) {
    if let Some(rest) = id.strip_prefix("ctx:") {
        commands::context_menu_chosen(app, rest);
        return;
    }
    match id {
        "settings" => show_window_with(app, "menu:settings", "settings=1"),
        "shortcuts-help" => show_window_with(app, "menu:shortcuts", "shortcuts=1"),
        "open-markdown" => {
            let app = app.clone();
            std::thread::spawn(move || {
                use tauri_plugin_dialog::DialogExt;
                let files = app.dialog().file().add_filter("Markdown", &["md", "markdown"]).blocking_pick_files().unwrap_or_default();
                for file in files {
                    if let Ok(path) = file.into_path() {
                        let handle = app.clone();
                        let _ = app.run_on_main_thread(move || open_markdown_file(&handle, &path));
                    }
                }
            });
        }
        "open-library" => open_library(app),
        "open-folder" => {
            let app = app.clone();
            std::thread::spawn(move || {
                use tauri_plugin_dialog::DialogExt;
                if let Some(Ok(path)) = app.dialog().file().blocking_pick_folder().map(|f| f.into_path()) {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        let _ = create_window(&handle, Some(path), "", None);
                    });
                }
            });
        }
        "quick-capture" => open_capture(app),
        "undo" | "redo" => run_edit_command(app, id),
        "zoom-reset" => {
            set_zoom(app, 1.0);
        }
        "zoom-in" => {
            set_zoom(app, step_zoom(current_zoom(app), true));
        }
        "zoom-out" => {
            set_zoom(app, step_zoom(current_zoom(app), false));
        }
        "reload" => {
            if let Some(win) = focused_window(app) {
                let _ = win.eval("location.reload()");
            }
        }
        "menu:trashNote" => {
            if focused_window(app).is_some_and(|w| w.label() != CAPTURE_LABEL) {
                send_to_focused(app, id);
            }
        }
        channel if channel.starts_with("menu:") || channel.starts_with("format:") => send_to_focused(app, channel),
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Attachments: scribe-asset://asset/<encoded absolute path>, only inside open notes folders.

fn asset_response(roots: &[PathBuf], uri: &str) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::Response;
    let not_found = || Response::builder().status(404).body(b"Not found".to_vec()).unwrap();
    let Some(path) = notes::from_asset_url(uri) else { return not_found() };
    let path = notes::normalize(&path);
    if !roots.iter().any(|root| path.starts_with(notes::normalize(root))) {
        return not_found();
    }
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder().header("Content-Type", mime_type(&path)).header("Access-Control-Allow-Origin", "*").body(bytes).unwrap(),
        Err(_) => not_found(),
    }
}

fn mime_type(path: &Path) -> &'static str {
    match path.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("heic") => "image/heic",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("tif" | "tiff") => "image/tiff",
        Some("pdf") => "application/pdf",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("txt" | "md") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// ---------------------------------------------------------------------------

fn markdown_args() -> Vec<PathBuf> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter(|a| {
            let lower = a.to_lowercase();
            lower.ends_with(".md") || lower.ends_with(".markdown")
        })
        .map(PathBuf::from)
        .collect()
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Scribe {
            windows: Mutex::new(HashMap::new()),
            zoom: Mutex::new(None),
            capture_root: Mutex::new(PathBuf::new()),
            capture_saving: AtomicBool::new(false),
            shortcut: Mutex::new(shortcuts::load()),
            popup: Mutex::new(None),
            counter: AtomicU64::new(1),
            opened_files: AtomicBool::new(false),
        })
        .register_asynchronous_uri_scheme_protocol(notes::ASSET_SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(asset_response(&known_roots(&app), &request.uri().to_string())));
        })
        .on_menu_event(|app, event| on_menu_event(app, event.id().as_ref()))
        .invoke_handler(commands::handler())
        .setup(|app| {
            let handle = app.handle().clone();
            {
                let state = state(&handle);
                let mut setting = state.shortcut.lock().unwrap();
                shortcuts::register_current(&handle, &mut setting);
            }
            refresh_menu(&handle);
            for file in markdown_args() {
                open_markdown_file(&handle, &file);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Scribe");

    app.run(|app, event| match event {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        RunEvent::Opened { urls } => {
            state(app).opened_files.store(true, Ordering::SeqCst);
            for file in urls.iter().filter_map(|u| u.to_file_path().ok()) {
                open_markdown_file(app, &file);
            }
        }
        // Finder delivers the files a launch was for just after startup; open the
        // notes library only when the launch wasn't for a file.
        RunEvent::Ready => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if handle.webview_windows().is_empty() && !state(&handle).opened_files.load(Ordering::SeqCst) {
                        let preview_root = std::env::var_os("SCRIBE_NOTES_ROOT").map(PathBuf::from);
                        if let Err(e) = create_window(&handle, preview_root, "", None) {
                            show_error(&handle, "Could not open Scribe", &e.to_string());
                        }
                    }
                });
            });
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows, .. } => {
            if !has_visible_windows && app.webview_windows().is_empty() {
                let _ = create_window(app, None, "", None);
            }
        }
        // Like other Mac apps, Scribe keeps running with no windows open.
        RunEvent::ExitRequested { api, code: None, .. } if cfg!(target_os = "macos") => api.prevent_exit(),
        RunEvent::Exit => {
            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            let _ = app.global_shortcut().unregister_all();
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachments_are_served_only_from_open_notes_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        std::fs::create_dir_all(root.join("assets")).unwrap();
        let image = root.join("assets/תמונה 1.png");
        std::fs::write(&image, [0x89, 0x50, 0x4e, 0x47]).unwrap();
        std::fs::write(dir.path().join("secret.txt"), "no").unwrap();
        let roots = vec![root.clone()];

        let served = asset_response(&roots, &notes::to_asset_url(&image));
        assert_eq!(served.status(), 200);
        assert_eq!(served.body()[1], 0x50);
        assert_eq!(served.headers()["Content-Type"], "image/png");
        assert_eq!(asset_response(&roots, &notes::to_asset_url(&dir.path().join("secret.txt"))).status(), 404);
        let traversal = format!("{}/..%2Fsecret.txt", notes::to_asset_url(&root));
        assert_eq!(asset_response(&roots, &traversal).status(), 404);
        assert_eq!(asset_response(&roots, "https://example.com/x.png").status(), 404);
    }

    #[test]
    fn zoom_steps_like_the_view_menu() {
        assert_eq!(step_zoom(1.0, true), 1.1);
        assert_eq!(step_zoom(1.05, false), 1.0);
        assert_eq!(step_zoom(1.5, true), MAX_ZOOM);
        assert_eq!(step_zoom(0.7, false), MIN_ZOOM);
        assert_eq!(normalize_zoom(9.0), 1.5);
        assert_eq!(normalize_zoom(f64::NAN), 1.0);
    }
}
