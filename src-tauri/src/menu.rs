//! The app menu. On macOS one menu serves every window, so it is rebuilt when focus
//! moves between the notes library and single-file windows, or when zoom changes.

use tauri::menu::{AboutMetadata, Menu, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::AppHandle;

/// Shortcuts the menu claims, so the Quick Capture shortcut can't take one of them.
pub const ACCELERATORS: &[&str] = &[
    "CmdOrCtrl+,", "CmdOrCtrl+N", "CmdOrCtrl+Shift+O", "CmdOrCtrl+Alt+O", "CmdOrCtrl+O", "CmdOrCtrl+S",
    "CmdOrCtrl+D", "CmdOrCtrl+Shift+R", "CmdOrCtrl+P", "CmdOrCtrl+[", "CmdOrCtrl+]", "CmdOrCtrl+F",
    "CmdOrCtrl+Alt+F", "CmdOrCtrl+Shift+F", "CmdOrCtrl+K", "CmdOrCtrl+B", "CmdOrCtrl+I", "CmdOrCtrl+Shift+C",
    "CmdOrCtrl+Shift+U", "CmdOrCtrl+Alt+=", "CmdOrCtrl+Alt+-", "CmdOrCtrl+Backspace",
];

pub struct MenuOptions {
    pub document_mode: bool,
    pub zoom: f64,
    pub capture_accelerator: String,
}

fn item(app: &AppHandle, id: &str, label: &str, accelerator: Option<&str>, enabled: bool) -> tauri::Result<tauri::menu::MenuItem<tauri::Wry>> {
    let mut builder = MenuItemBuilder::with_id(id, label).enabled(enabled);
    if let Some(accelerator) = accelerator {
        builder = builder.accelerator(accelerator);
    }
    builder.build(app)
}

pub fn build(app: &AppHandle, options: &MenuOptions) -> tauri::Result<Menu<tauri::Wry>> {
    let library = !options.document_mode;
    let sep = || PredefinedMenuItem::separator(app);

    let app_menu = SubmenuBuilder::new(app, "Scribe")
        .item(&PredefinedMenuItem::about(app, Some("About Scribe"), Some(AboutMetadata { name: Some("Scribe".into()), version: Some(app.package_info().version.to_string()), ..Default::default() }))?)
        .item(&item(app, "settings", "Settings…", Some("CmdOrCtrl+,"), true)?)
        .item(&sep()?)
        .item(&PredefinedMenuItem::services(app, None)?)
        .item(&sep()?)
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .item(&sep()?)
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let mut file = SubmenuBuilder::new(app, "File");
    if library {
        file = file
            .item(&item(app, "menu:newNote", "New Note", Some("CmdOrCtrl+N"), true)?)
            .item(&item(app, "menu:quickSwitcher", "Quick Switcher...", Some("CmdOrCtrl+Shift+O"), true)?)
            .item(&sep()?);
    }
    file = file.item(&item(app, "open-markdown", "Open Markdown File…", Some("CmdOrCtrl+Alt+O"), true)?);
    if !library {
        file = file
            .item(&item(app, "open-library", "Open Notes Library", None, true)?)
            .item(&item(app, "menu:renameFile", "Rename File…", None, true)?)
            .item(&item(app, "menu:documentHistory", "Version History…", None, true)?);
    }
    file = file
        .item(&item(app, "open-folder", "Open Folder in New Window...", Some("CmdOrCtrl+O"), true)?)
        .item(&sep()?)
        .item(&item(app, "quick-capture", "Quick Capture…", Some(&options.capture_accelerator), true)?)
        .item(&item(app, "menu:saveNote", if library { "Save Note" } else { "Save File" }, Some("CmdOrCtrl+S"), true)?);
    if library {
        // No accelerator here: while typing, Cmd+Backspace deletes to the start of the
        // line. The page trashes the note itself when the shortcut comes from outside text.
        file = file
            .item(&item(app, "menu:trashNote", "Move Note to Trash", None, true)?)
            .item(&item(app, "menu:duplicateNote", "Duplicate Note", Some("CmdOrCtrl+D"), true)?);
    }
    file = file
        .item(&item(app, "menu:revealInFinder", "Reveal in Finder", Some("CmdOrCtrl+Shift+R"), true)?)
        .item(&sep()?)
        .item(&item(app, "menu:exportPDF", "Export as PDF...", None, true)?)
        .item(&item(app, "menu:printNote", "Print...", Some("CmdOrCtrl+P"), true)?);
    if library {
        file = file
            .item(&sep()?)
            .item(&item(app, "menu:goBack", "Back in History", Some("CmdOrCtrl+["), true)?)
            .item(&item(app, "menu:goForward", "Forward in History", Some("CmdOrCtrl+]"), true)?);
    }
    let file = file.item(&sep()?).item(&PredefinedMenuItem::close_window(app, None)?).build()?;

    let mut edit = SubmenuBuilder::new(app, "Edit")
        .item(&item(app, "undo", "Undo", Some("CmdOrCtrl+Z"), true)?)
        .item(&item(app, "redo", "Redo", Some("Shift+CmdOrCtrl+Z"), true)?)
        .item(&sep()?)
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .item(&sep()?)
        .item(&item(app, "menu:find", "Find in Note...", Some("CmdOrCtrl+F"), true)?);
    if library {
        edit = edit.item(&item(app, "menu:searchNotes", "Search Notes…", Some("CmdOrCtrl+Alt+F"), true)?);
    }
    let edit = edit.item(&item(app, "menu:findReplace", "Find and Replace...", Some("CmdOrCtrl+Shift+F"), true)?).build()?;

    let format = SubmenuBuilder::new(app, "Format")
        .item(&item(app, "format:link", "Add or Edit Link…", Some("CmdOrCtrl+K"), true)?)
        .item(&item(app, "format:bold", "Bold", Some("CmdOrCtrl+B"), true)?)
        .item(&item(app, "format:italic", "Italic", Some("CmdOrCtrl+I"), true)?)
        .item(&item(app, "format:task", "Toggle Checklist", Some("CmdOrCtrl+Shift+C"), true)?)
        .item(&item(app, "format:checkTask", "Check / Uncheck Current Task", Some("CmdOrCtrl+Shift+U"), true)?)
        .item(&item(app, "format:sortTasks", "Move Completed Tasks to Bottom", None, true)?)
        .item(&sep()?)
        .item(&item(app, "format:fontLarger", "Bigger Text", Some("CmdOrCtrl+Alt+="), true)?)
        .item(&item(app, "format:fontSmaller", "Smaller Text", Some("CmdOrCtrl+Alt+-"), true)?)
        .item(&item(app, "format:fontReset", "Default Text Size", None, true)?)
        .build()?;

    let zoom = options.zoom;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "zoom-reset", "Actual Size", Some("CmdOrCtrl+0"), (zoom - 1.0).abs() > 0.001)?)
        .item(&item(app, "zoom-in", "Zoom In", Some("CmdOrCtrl+="), zoom < crate::MAX_ZOOM - 0.001)?)
        .item(&item(app, "zoom-out", "Zoom Out", Some("CmdOrCtrl+-"), zoom > crate::MIN_ZOOM + 0.001)?)
        .item(&sep()?)
        .item(&item(app, "reload", "Reload", Some("CmdOrCtrl+R"), true)?)
        .item(&sep()?)
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    let window = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, Some("Zoom"))?)
        .build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&item(app, "shortcuts-help", "Keyboard Shortcuts", None, true)?).build()?;

    let menu = Menu::with_items(app, &[&app_menu, &file, &edit, &format, &view, &window, &help])?;
    set_system_menus(&window, &help);
    Ok(menu)
}

#[cfg(target_os = "macos")]
fn set_system_menus(window: &Submenu<tauri::Wry>, help: &Submenu<tauri::Wry>) {
    let _ = window.set_as_windows_menu_for_nsapp();
    let _ = help.set_as_help_menu_for_nsapp();
}

#[cfg(not(target_os = "macos"))]
fn set_system_menus(_window: &Submenu<tauri::Wry>, _help: &Submenu<tauri::Wry>) {}
