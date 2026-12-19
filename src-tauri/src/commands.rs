//! What the page can ask of the native side. Every path the page sends is checked
//! against the notes folder of the window that sent it.

use crate::{notes, paths, shortcuts, state, Kind, Popup};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::menu::{IsMenuItem, Menu, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

type Result<T> = std::result::Result<T, String>;

pub fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        date_time_preferences,
        title_bar_double_click,
        get_zoom,
        set_zoom,
        step_zoom,
        close_window,
        open_library_window,
        get_shortcuts,
        set_capture_shortcut,
        search_excerpts,
        list_versions,
        preview_version,
        restore_version,
        capture_info,
        save_capture,
        close_capture,
        open_capture,
        list_notes_tree,
        load_folder_appearances,
        save_folder_appearances,
        read_note,
        save_note,
        create_note,
        rename_note,
        move_note,
        trash_note,
        restore_note,
        permanent_delete_note,
        empty_trash,
        get_notes_path,
        set_notes_path,
        select_folder,
        search_notes,
        confirm_destructive,
        show_message,
        save_attachment,
        open_attachment,
        open_external,
        show_in_finder,
        duplicate_note,
        create_folder,
        rename_folder,
        delete_folder,
        copy_to_clipboard,
        show_note_context_menu,
        show_folder_context_menu,
        export_document,
        print_note,
    ]
}

fn root_of(window: &WebviewWindow) -> PathBuf {
    crate::window_root(window.app_handle(), window.label())
}

fn inside(window: &WebviewWindow, path: &str) -> Result<PathBuf> {
    notes::assert_inside_root(&root_of(window), Path::new(path))
}

fn is_document(window: &WebviewWindow) -> bool {
    crate::window_kind(window.app_handle(), window.label()) == Some(Kind::Document)
}

fn defaults_read(key: &str) -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let output = std::process::Command::new("/usr/bin/defaults").args(["read", "-g", key]).output().ok()?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}

// ---------------------------------------------------------------------------
// System and windows

/// The raw system settings; the page turns them into a locale it can format with.
#[tauri::command]
async fn date_time_preferences() -> Value {
    let locale = defaults_read("AppleLocale");
    let force24 = defaults_read("AppleICUForce24HourTime").map(|v| v == "1" || v == "true");
    let force12 = defaults_read("AppleICUForce12HourTime").map(|v| v == "1" || v == "true");
    json!({ "locale": locale, "force24": force24 == Some(true), "force12": force12 == Some(true) })
}

#[tauri::command]
async fn title_bar_double_click(window: WebviewWindow) -> Result<()> {
    if window.is_fullscreen().unwrap_or(false) {
        return Ok(());
    }
    match defaults_read("AppleActionOnDoubleClick").as_deref() {
        Some("None") => {}
        Some("Minimize") => window.minimize().map_err(notes::err)?,
        _ => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(notes::err)?;
            } else {
                window.maximize().map_err(notes::err)?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn get_zoom(app: AppHandle) -> f64 {
    crate::current_zoom(&app)
}

#[tauri::command]
async fn set_zoom(app: AppHandle, factor: f64) -> f64 {
    crate::set_zoom(&app, factor)
}

#[tauri::command]
async fn step_zoom(app: AppHandle, direction: i32) -> f64 {
    let current = crate::current_zoom(&app);
    let next = match direction {
        0 => 1.0,
        d => crate::step_zoom(current, d > 0),
    };
    crate::set_zoom(&app, next)
}

#[tauri::command]
async fn close_window(window: WebviewWindow) -> Result<()> {
    window.close().map_err(notes::err)
}

#[tauri::command]
async fn open_library_window(app: AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || crate::open_library(&handle));
}

#[tauri::command]
async fn get_shortcuts(app: AppHandle) -> Value {
    shortcuts::state_json(&state(&app).shortcut.lock().unwrap())
}

#[tauri::command]
async fn set_capture_shortcut(app: AppHandle, config: shortcuts::CaptureShortcut) -> Result<Value> {
    let result = {
        let state = state(&app);
        let mut setting = state.shortcut.lock().unwrap();
        shortcuts::update(&app, &mut setting, config)?
    };
    crate::refresh_menu(&app);
    let _ = app.emit("shortcuts:changed", result.clone());
    Ok(result)
}

// ---------------------------------------------------------------------------
// Quick Capture

#[tauri::command]
async fn capture_info(app: AppHandle) -> Value {
    let state = state(&app);
    let setting = state.shortcut.lock().unwrap();
    json!({ "rootPath": *state.capture_root.lock().unwrap(), "shortcutAvailable": setting.available, "shortcutLabel": shortcuts::label(&setting.config) })
}

#[tauri::command]
async fn save_capture(window: WebviewWindow, title: String, content: String) -> Result<notes::NoteMeta> {
    let app = window.app_handle().clone();
    if window.label() != crate::CAPTURE_LABEL || state(&app).capture_saving.swap(true, Ordering::SeqCst) {
        return Err("Capture is already saving.".into());
    }
    let result = (|| {
        if title.trim().is_empty() && content.trim().is_empty() {
            return Err("Write something before saving.".to_string());
        }
        let root = root_of(&window);
        fs::create_dir_all(&root).map_err(notes::err)?;
        let title = if title.trim().is_empty() { "Quick Note" } else { title.trim() };
        let note = notes::create_note(&root, &root, Some(title), Some(&content), window.label())?;
        crate::broadcast_changed(&app, &root, &[note.file_path.clone()], true);
        Ok(note)
    })();
    state(&app).capture_saving.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
async fn close_capture(window: WebviewWindow) -> Result<()> {
    if window.label() == crate::CAPTURE_LABEL {
        window.close().map_err(notes::err)?;
    }
    Ok(())
}

#[tauri::command]
async fn open_capture(app: AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || crate::open_capture(&handle));
}

// ---------------------------------------------------------------------------
// Folder appearances live in the notes folder's .scribe.json

const CONFIG_FILE: &str = ".scribe.json";
const LEGACY_APPEARANCES_FILE: &str = ".scribe-folder-appearances.json";

fn sanitize_appearances(value: &Value) -> Map<String, Value> {
    let mut output = Map::new();
    let Some(entries) = value.as_object() else { return output };
    for (folder, item) in entries.iter().take(1000) {
        let Some(data) = item.as_object() else { continue };
        if folder.chars().count() > 2048 {
            continue;
        }
        let mut appearance = Map::new();
        if let Some(icon) = data.get("icon").and_then(Value::as_str).filter(|s| s.encode_utf16().count() <= 64) {
            appearance.insert("icon".into(), icon.into());
        }
        if let Some(color) = data.get("color").and_then(Value::as_str).filter(|s| s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())) {
            appearance.insert("color".into(), color.into());
        }
        if let Some(emoji) = data.get("emoji").and_then(Value::as_str).filter(|s| s.encode_utf16().count() <= 32) {
            appearance.insert("emoji".into(), emoji.into());
        }
        if !appearance.is_empty() {
            output.insert(folder.clone(), Value::Object(appearance));
        }
    }
    output
}

fn read_config(path: &Path) -> Result<Option<Map<String, Value>>> {
    match fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(map)) => Ok(Some(map)),
            _ => Err("Invalid Scribe notes configuration.".into()),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn real_root(window: &WebviewWindow) -> Result<PathBuf> {
    fs::canonicalize(root_of(window)).map_err(notes::err)
}

#[tauri::command]
async fn load_folder_appearances(window: WebviewWindow) -> Result<Option<Map<String, Value>>> {
    let root = real_root(&window)?;
    if let Some(config) = read_config(&root.join(CONFIG_FILE))? {
        return Ok(Some(sanitize_appearances(config.get("folderAppearances").unwrap_or(&Value::Null))));
    }
    let legacy_path = root.join(LEGACY_APPEARANCES_FILE);
    let Some(legacy) = read_config(&legacy_path)? else { return Ok(None) };
    let legacy_value = if legacy.get("version").and_then(Value::as_f64) == Some(1.0) { legacy.get("folders").cloned().unwrap_or(Value::Null) } else { Value::Object(legacy) };
    let appearances = sanitize_appearances(&legacy_value);
    paths::write_json(&root.join(CONFIG_FILE), &json!({ "version": 1, "folderAppearances": appearances })).map_err(notes::err)?;
    let _ = fs::remove_file(legacy_path);
    Ok(Some(appearances))
}

#[tauri::command]
async fn save_folder_appearances(window: WebviewWindow, appearances: Value) -> Result<()> {
    let root = real_root(&window)?;
    let path = root.join(CONFIG_FILE);
    let mut config = read_config(&path)?.unwrap_or_default();
    if !config.get("version").is_some_and(|v| v.as_f64().is_some_and(|n| n != 0.0)) {
        config.insert("version".into(), json!(1));
    }
    config.insert("folderAppearances".into(), Value::Object(sanitize_appearances(&appearances)));
    paths::write_json(&path, &Value::Object(config)).map_err(notes::err)
}

// ---------------------------------------------------------------------------
// Notes

#[tauri::command]
async fn list_notes_tree(window: WebviewWindow) -> notes::NotesTree {
    let root = root_of(&window);
    match crate::window_document(window.app_handle(), window.label()) {
        Some(document) => notes::read_single_note_tree(&document, &root),
        None => notes::read_all_notes_tree(&root),
    }
}

#[tauri::command]
async fn read_note(window: WebviewWindow, file_path: String) -> Result<Value> {
    let path = inside(&window, &file_path)?;
    notes::with_file_lock(&path, || notes::read_note(&path))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavePayload {
    file_path: String,
    markdown: String,
    expected_markdown: Option<String>,
}

#[tauri::command]
async fn save_note(window: WebviewWindow, payload: SavePayload) -> Result<Value> {
    let path = inside(&window, &payload.file_path)?;
    notes::with_file_lock(&path, || notes::save_note(&path, &payload.markdown, window.label(), payload.expected_markdown.as_deref()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePayload {
    folder_path: Option<String>,
    title: Option<String>,
    content: Option<String>,
}

#[tauri::command]
async fn create_note(window: WebviewWindow, payload: CreatePayload) -> Result<notes::NoteMeta> {
    if is_document(&window) {
        return Err("Create new notes from the notes library.".into());
    }
    let root = root_of(&window);
    let folder = match payload.folder_path.filter(|f| !f.is_empty()) {
        Some(folder) => notes::assert_inside_root(&root, Path::new(&folder))?,
        None => root.clone(),
    };
    notes::create_note(&root, &folder, payload.title.as_deref(), payload.content.as_deref(), window.label())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePayload {
    file_path: String,
    new_title: String,
}

#[tauri::command]
async fn rename_note(window: WebviewWindow, payload: RenamePayload) -> Result<notes::NoteMeta> {
    let root = root_of(&window);
    let path = inside(&window, &payload.file_path)?;
    let note = notes::with_file_lock(&path, || notes::rename_note(&root, &path, &payload.new_title, window.label()))?;
    crate::track_document(window.app_handle(), window.label(), Path::new(&note.file_path));
    Ok(note)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovePayload {
    file_path: String,
    target_folder_path: String,
}

#[tauri::command]
async fn move_note(window: WebviewWindow, payload: MovePayload) -> Result<notes::NoteMeta> {
    let root = root_of(&window);
    let path = inside(&window, &payload.file_path)?;
    let target = inside(&window, &payload.target_folder_path)?;
    notes::move_note(&root, &path, &target, window.label())
}

#[tauri::command]
async fn trash_note(window: WebviewWindow, file_path: String, from_library: bool) -> Result<String> {
    if from_library && is_document(&window) {
        return Err("Manage standalone files in Finder.".into());
    }
    let root = root_of(&window);
    let path = inside(&window, &file_path)?;
    notes::with_file_lock(&path, || notes::move_to_trash(&path, &root, window.label()))
}

#[tauri::command]
async fn restore_note(window: WebviewWindow, file_path: String) -> Result<String> {
    let path = inside(&window, &file_path)?;
    notes::restore_from_trash(&path, &root_of(&window), window.label())
}

#[tauri::command]
async fn permanent_delete_note(window: WebviewWindow, file_path: String) -> Result<()> {
    let path = inside(&window, &file_path)?;
    notes::permanent_delete(&path, &root_of(&window), window.label())
}

#[tauri::command]
async fn empty_trash(window: WebviewWindow) -> Result<()> {
    notes::empty_trash(&root_of(&window), window.label())
}

#[tauri::command]
async fn get_notes_path(window: WebviewWindow) -> String {
    root_of(&window).to_string_lossy().into_owned()
}

fn switch_root(window: &WebviewWindow, root: PathBuf) -> String {
    let app = window.app_handle();
    crate::set_window_root(app, window.label(), root, None, true);
    let _ = window.set_title("Scribe");
    crate::refresh_menu(app);
    root_of(window).to_string_lossy().into_owned()
}

#[tauri::command]
async fn set_notes_path(window: WebviewWindow, path: String) -> String {
    let root = switch_root(&window, PathBuf::from(path));
    let _ = window.emit_to(window.label(), "notes:rootChanged", root.clone());
    root
}

#[tauri::command]
async fn select_folder(window: WebviewWindow) -> Option<String> {
    let picked = window.dialog().file().set_parent(&window).blocking_pick_folder()?;
    let path = picked.into_path().ok()?;
    Some(switch_root(&window, path))
}

#[tauri::command]
async fn search_notes(window: WebviewWindow, query: String) -> Vec<String> {
    notes::search_notes(&root_of(&window), &query)
}

#[tauri::command]
async fn search_excerpts(window: WebviewWindow, query: String) -> Vec<Value> {
    notes::search_excerpts(&root_of(&window), &query)
}

#[tauri::command]
async fn list_versions(window: WebviewWindow, file_path: String) -> Result<Vec<Value>> {
    let path = inside(&window, &file_path)?;
    notes::with_file_lock(&path, || notes::list_versions(&path))
}

#[tauri::command]
async fn preview_version(window: WebviewWindow, file_path: String, id: String) -> Result<String> {
    let path = inside(&window, &file_path)?;
    notes::with_file_lock(&path, || notes::preview_version(&path, &id))
}

#[tauri::command]
async fn restore_version(window: WebviewWindow, file_path: String, id: String) -> Result<()> {
    let root = root_of(&window);
    let path = inside(&window, &file_path)?;
    notes::with_file_lock(&path, || notes::restore_version(&path, &id, window.label()))?;
    crate::broadcast_changed(window.app_handle(), &root, &[file_path], false);
    Ok(())
}

#[tauri::command]
async fn duplicate_note(window: WebviewWindow, file_path: String) -> Result<notes::NoteMeta> {
    if is_document(&window) {
        return Err("Duplicate notes from the notes library.".into());
    }
    let path = inside(&window, &file_path)?;
    notes::duplicate_note(&root_of(&window), &path, window.label())
}

#[tauri::command]
async fn create_folder(window: WebviewWindow, parent_path: String, name: String) -> Result<String> {
    let parent = inside(&window, &parent_path)?;
    notes::create_folder(&parent, &name, window.label())
}

#[tauri::command]
async fn rename_folder(window: WebviewWindow, folder_path: String, new_name: String) -> Result<String> {
    let folder = inside(&window, &folder_path)?;
    notes::rename_folder(&folder, &new_name, window.label())
}

#[tauri::command]
async fn delete_folder(window: WebviewWindow, folder_path: String) -> Result<()> {
    let root = root_of(&window);
    let folder = inside(&window, &folder_path)?;
    if notes::normalize(&folder) == notes::normalize(&root) {
        return Err("Refusing to delete the notes root folder".into());
    }
    notes::delete_folder(&folder, &root, window.label())
}

// ---------------------------------------------------------------------------
// Attachments, export, print

#[tauri::command]
async fn save_attachment(window: WebviewWindow, note_file_path: String, file_name: String, data: Vec<u8>) -> Result<Value> {
    inside(&window, &note_file_path)?;
    notes::save_attachment(&root_of(&window), &file_name, &data, window.label())
}

fn real_inside(window: &WebviewWindow, target: &Path) -> Result<PathBuf> {
    let root = root_of(window);
    notes::assert_inside_root(&root, target)?;
    let actual = fs::canonicalize(target).map_err(notes::err)?;
    notes::assert_inside_root(&fs::canonicalize(&root).map_err(notes::err)?, &actual)?;
    Ok(actual)
}

#[tauri::command]
async fn open_attachment(window: WebviewWindow, url: String) -> Result<()> {
    let target = notes::from_asset_url(&url).ok_or("Invalid attachment.")?;
    let actual = real_inside(&window, &target)?;
    window.opener().open_path(actual.to_string_lossy(), None::<&str>).map_err(notes::err)
}

#[tauri::command]
async fn open_external(app: AppHandle, url: String) -> bool {
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        return app.opener().open_url(url, None::<&str>).is_ok();
    }
    false
}

#[tauri::command]
async fn show_in_finder(app: AppHandle, file_path: String) -> bool {
    !file_path.is_empty() && app.opener().reveal_item_in_dir(&file_path).is_ok()
}

#[tauri::command]
async fn copy_to_clipboard(app: AppHandle, text: String) -> bool {
    app.clipboard().write_text(text).is_ok()
}

#[tauri::command]
async fn export_document(window: WebviewWindow, file_path: String, content: String, format: String) -> Result<bool> {
    let root = root_of(&window);
    let source = inside(&window, &file_path)?;
    if format != "md" && format != "html" {
        return Err("Unsupported export format.".into());
    }
    let stem = source.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Note".into());
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(format!("{stem}.{format}"))
        .add_filter(if format == "md" { "Markdown" } else { "HTML" }, &[format.as_str()])
        .blocking_save_file();
    let Some(destination) = picked.and_then(|p| p.into_path().ok()) else { return Ok(false) };
    let dest_dir = destination.parent().map(Path::to_path_buf).unwrap_or_default();
    let dest_stem = destination.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();

    let mut asset_folder: Option<PathBuf> = None;
    let mut copied: Vec<(PathBuf, String)> = Vec::new();
    let mut to_copy: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut failure: Option<String> = None;
    let real_root = fs::canonicalize(&root).map_err(notes::err)?;
    let output = notes::rewrite_image_references(&content, |url| {
        let Some(source) = notes::from_asset_url(url) else { return url.to_string() };
        let actual = match notes::assert_inside_root(&root, &source).and_then(|_| fs::canonicalize(&source).map_err(notes::err)).and_then(|a| notes::assert_inside_root(&real_root, &a)) {
            Ok(a) => a,
            Err(e) => {
                failure.get_or_insert(e);
                return url.to_string();
            }
        };
        if let Some((_, relative)) = copied.iter().find(|(p, _)| *p == actual) {
            return relative.clone();
        }
        let folder = asset_folder.get_or_insert_with(|| {
            let folder = dest_dir.join(format!("{dest_stem}-assets-{}", &uuid::Uuid::new_v4().simple().to_string()[..6]));
            let _ = fs::create_dir_all(&folder);
            folder
        });
        let name = format!("{}-{}", copied.len() + 1, actual.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
        let target = folder.join(&name);
        let folder_name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let relative = format!("{}/{}", notes::encode_component(&folder_name), notes::encode_component(&name));
        to_copy.push((actual.clone(), target));
        copied.push((actual, relative.clone()));
        relative
    });
    let cleanup = |asset_folder: &Option<PathBuf>| {
        if let Some(folder) = asset_folder {
            let _ = fs::remove_dir_all(folder);
        }
    };
    if let Some(error) = failure {
        cleanup(&asset_folder);
        return Err(error);
    }
    let temporary = dest_dir.join(format!(".scribe-export-{}", uuid::Uuid::new_v4().simple()));
    let result = (|| -> Result<()> {
        for (from, to) in &to_copy {
            fs::copy(from, to).map_err(notes::err)?;
        }
        fs::write(&temporary, &output).map_err(notes::err)?;
        fs::rename(&temporary, &destination).map_err(notes::err)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&temporary);
        cleanup(&asset_folder);
        return Err(error);
    }
    Ok(true)
}

#[tauri::command]
async fn print_note(window: WebviewWindow) -> bool {
    window.print().is_ok()
}

// ---------------------------------------------------------------------------
// Dialogs

#[tauri::command]
async fn confirm_destructive(window: WebviewWindow, message: Option<String>, detail: Option<String>, confirm_label: Option<String>) -> bool {
    window
        .dialog()
        .message(detail.unwrap_or_default())
        .title(message.unwrap_or_else(|| "Are you sure?".into()))
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(confirm_label.unwrap_or_else(|| "Delete".into()), "Cancel".into()))
        .parent(&window)
        .blocking_show()
}

#[tauri::command]
async fn show_message(window: WebviewWindow, message: Option<String>, detail: Option<String>, kind: Option<String>) -> bool {
    let kind = match kind.as_deref() {
        Some("error") => MessageDialogKind::Error,
        Some("warning") => MessageDialogKind::Warning,
        _ => MessageDialogKind::Info,
    };
    window.dialog().message(detail.unwrap_or_default()).title(message.unwrap_or_default()).kind(kind).parent(&window).blocking_show();
    true
}

// ---------------------------------------------------------------------------
// Context menus. The pick comes back through the menu event; a menu closed without
// a pick answers null.

enum Entry {
    Item(&'static str, Option<&'static str>, Value),
    Label(String, Value),
    Separator,
    Sub(String, Vec<Entry>),
}

fn build_entries(app: &AppHandle, popup: u64, entries: &[Entry], actions: &mut Vec<Value>) -> tauri::Result<Vec<Box<dyn IsMenuItem<tauri::Wry>>>> {
    let mut items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    for entry in entries {
        match entry {
            Entry::Separator => items.push(Box::new(PredefinedMenuItem::separator(app)?)),
            Entry::Item(label, accelerator, action) => {
                actions.push(action.clone());
                let mut builder = MenuItemBuilder::with_id(format!("ctx:{popup}:{}", actions.len() - 1), *label);
                if let Some(accelerator) = accelerator {
                    builder = builder.accelerator(*accelerator);
                }
                items.push(Box::new(builder.build(app)?));
            }
            Entry::Label(label, action) => {
                actions.push(action.clone());
                items.push(Box::new(MenuItemBuilder::with_id(format!("ctx:{popup}:{}", actions.len() - 1), label).build(app)?));
            }
            Entry::Sub(label, children) => {
                let built = build_entries(app, popup, children, actions)?;
                let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
                let sub: Submenu<tauri::Wry> = SubmenuBuilder::new(app, label).items(&refs).build()?;
                items.push(Box::new(sub));
            }
        }
    }
    Ok(items)
}

fn show_context_menu(window: &WebviewWindow, entries: Vec<Entry>, position: Option<(f64, f64)>) -> Result<Value> {
    let app = window.app_handle().clone();
    let id = state(&app).counter.fetch_add(1, Ordering::SeqCst);
    let mut actions = Vec::new();
    let items = build_entries(&app, id, &entries, &mut actions).map_err(notes::err)?;
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = items.iter().map(|b| b.as_ref()).collect();
    let menu = Menu::with_items(&app, &refs).map_err(notes::err)?;
    let (tx, rx) = std::sync::mpsc::channel();
    if let Some(previous) = state(&app).popup.lock().unwrap().replace(Popup { id, actions, reply: tx }) {
        let _ = previous.reply.send(Value::Null);
    }
    let shown = match position {
        Some((x, y)) => {
            let zoom = crate::current_zoom(&app);
            window.popup_menu_at(&menu, LogicalPosition::new((x * zoom).max(0.0), (y * zoom).max(0.0)))
        }
        None => window.popup_menu(&menu),
    };
    shown.map_err(notes::err)?;
    // On macOS the menu is modal, so it has closed by now; the pick may still be on its way.
    let wait = if cfg!(target_os = "macos") { Duration::from_millis(300) } else { Duration::from_secs(120) };
    let answer = rx.recv_timeout(wait).unwrap_or(Value::Null);
    let mut slot = state(&app).popup.lock().unwrap();
    if slot.as_ref().is_some_and(|p| p.id == id) {
        *slot = None;
    }
    Ok(answer)
}

/// Runs a context menu pick ("<menu>:<index>") and answers the page that opened it.
pub fn context_menu_chosen(app: &AppHandle, id: &str) {
    let Some((menu, index)) = id.split_once(':') else { return };
    let (Ok(menu), Ok(index)) = (menu.parse::<u64>(), index.parse::<usize>()) else { return };
    let Some(popup) = state(app).popup.lock().unwrap().take_if(|p| p.id == menu) else { return };
    let Some(action) = popup.actions.get(index).cloned() else { return };
    let path = action.get("filePath").or_else(|| action.get("folderPath")).and_then(Value::as_str).unwrap_or_default().to_string();
    match action["action"].as_str() {
        Some("revealInFinder") => {
            let _ = app.opener().reveal_item_in_dir(&path);
        }
        Some("openInNewWindow") => {
            let parent = Path::new(&path).parent().map(Path::to_path_buf);
            let _ = crate::create_window(app, parent, "", None);
        }
        Some("copyLink") => {
            let _ = app.clipboard().write_text(format!("[[{}]]", action["title"].as_str().unwrap_or_default()));
        }
        Some("copyPath") => {
            let _ = app.clipboard().write_text(path);
        }
        _ => {}
    }
    let mut answer = action;
    if let Some(map) = answer.as_object_mut() {
        map.remove("title");
    }
    let _ = popup.reply.send(answer);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMenuPayload {
    note: Value,
    #[serde(default)]
    is_pinned: bool,
    #[serde(default)]
    is_trash: bool,
    #[serde(default)]
    folders: Vec<Value>,
    position: Option<Value>,
}

fn folder_entries(nodes: &[Value], file: &str) -> Vec<Entry> {
    nodes
        .iter()
        .map(|node| {
            let name = node["name"].as_str().unwrap_or_default().to_string();
            let path = node["path"].as_str().unwrap_or_default();
            let action = json!({ "action": "moveToFolder", "filePath": file, "targetPath": path });
            match node["children"].as_array().filter(|c| !c.is_empty()) {
                // A folder with subfolders lists itself first so it can be chosen too.
                Some(children) => {
                    let mut entries = vec![Entry::Label(name.clone(), action), Entry::Separator];
                    entries.extend(folder_entries(children, file));
                    Entry::Sub(name, entries)
                }
                None => Entry::Label(name, action),
            }
        })
        .collect()
}

#[tauri::command]
async fn show_note_context_menu(window: WebviewWindow, payload: NoteMenuPayload) -> Result<Value> {
    let file = payload.note["filePath"].as_str().unwrap_or_default().to_string();
    let title = payload.note["title"].as_str().unwrap_or_default().to_string();
    let act = |name: &str| json!({ "action": name, "filePath": file });
    let mut entries = Vec::new();
    if !payload.is_trash {
        entries.push(Entry::Item(if payload.is_pinned { "Unpin Note" } else { "Pin Note" }, None, act("togglePin")));
        entries.push(Entry::Item("Duplicate Note", Some("CmdOrCtrl+D"), act("duplicate")));
        entries.push(Entry::Separator);
        entries.push(Entry::Item("Reveal in Finder", Some("CmdOrCtrl+Shift+R"), act("revealInFinder")));
        entries.push(Entry::Item("Open in New Window", None, act("openInNewWindow")));
        entries.push(Entry::Separator);
        if let Some(root) = payload.folders.first() {
            let mut sub = folder_entries(root["children"].as_array().map(Vec::as_slice).unwrap_or_default(), &file);
            if !sub.is_empty() {
                sub.push(Entry::Separator);
            }
            sub.push(Entry::Label("Uncategorized".into(), json!({ "action": "moveToFolder", "filePath": file, "targetPath": root["path"] })));
            entries.push(Entry::Sub("Move to Folder".into(), sub));
        }
        entries.push(Entry::Item("Copy Note Link", None, json!({ "action": "copyLink", "filePath": file, "title": title })));
        entries.push(Entry::Item("Copy File Path", None, act("copyPath")));
        entries.push(Entry::Separator);
        entries.push(Entry::Item("Export as PDF...", None, act("exportPDF")));
        entries.push(Entry::Separator);
        entries.push(Entry::Item("Move to Trash", None, act("trash")));
    } else {
        entries.push(Entry::Item("Restore Note", None, act("restore")));
        entries.push(Entry::Item("Reveal in Finder", None, act("revealInFinder")));
        entries.push(Entry::Separator);
        entries.push(Entry::Item("Delete Permanently", None, act("permanentDelete")));
    }
    let position = payload.position.and_then(|p| Some((p["x"].as_f64()?, p["y"].as_f64()?)));
    show_context_menu(&window, entries, position)
}

#[tauri::command]
async fn show_folder_context_menu(window: WebviewWindow, folder_path: String, is_root: bool) -> Result<Value> {
    let act = |name: &str| json!({ "action": name, "folderPath": folder_path });
    let mut entries = vec![
        Entry::Item("Customize Folder Icon...", None, act("customizeIcon")),
        Entry::Separator,
        Entry::Item("New Note in Folder", None, act("newNote")),
        Entry::Item("New Subfolder...", None, act("newSubfolder")),
        Entry::Separator,
        Entry::Item("Reveal in Finder", None, act("revealInFinder")),
    ];
    if !is_root {
        entries.push(Entry::Separator);
        entries.push(Entry::Item("Rename Folder...", None, act("renameFolder")));
        entries.push(Entry::Item("Delete Folder", None, act("deleteFolder")));
    }
    show_context_menu(&window, entries, None)
}
