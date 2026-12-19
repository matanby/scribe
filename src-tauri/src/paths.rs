//! Where Scribe keeps its own settings. The folder is the same one the Electron app
//! used, so the notes folder choice, version history and window placement carry over.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

pub fn data_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = std::env::var_os("SCRIBE_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| dirs::data_dir().unwrap_or_else(|| home().join(".config")).join("Scribe"));
        let _ = fs::create_dir_all(&dir);
        dir
    })
    .clone()
}

pub fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

fn config_path() -> PathBuf {
    data_dir().join("scribe-config.json")
}

pub fn default_notes_path() -> PathBuf {
    dirs::document_dir().unwrap_or_else(|| home().join("Documents")).join("Scribe Notes")
}

pub fn load_saved_root() -> PathBuf {
    if let Ok(root) = std::env::var("SCRIBE_NOTES_ROOT") {
        return PathBuf::from(root);
    }
    read_json(&config_path())
        .and_then(|v| v["notesPath"].as_str().map(PathBuf::from))
        .filter(|p| p.exists())
        .unwrap_or_else(default_notes_path)
}

pub fn save_saved_root(path: &std::path::Path) {
    if std::env::var("SCRIBE_NOTES_ROOT").is_ok() {
        return;
    }
    let _ = fs::write(config_path(), serde_json::to_string_pretty(&json!({ "notesPath": path })).unwrap());
}

pub fn read_json(path: &std::path::Path) -> Option<Value> {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok())
}

/// Writes through a temporary file so a crash never leaves half a file.
pub fn write_json(path: &std::path::Path, value: &Value) -> std::io::Result<()> {
    let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&temporary, serde_json::to_string_pretty(value).unwrap())?;
    fs::rename(&temporary, path).inspect_err(|_| {
        let _ = fs::remove_file(&temporary);
    })
}
