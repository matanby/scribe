//! Carries the Electron app's page settings (pinned notes, appearance, pane widths,
//! sort order) into the new app once. They lived in Chromium's localStorage.

use crate::paths;
use serde_json::{Map, Value};
use std::fs;
use std::path::Path;

fn decode(value: &[u8]) -> Option<String> {
    match value.split_first()? {
        (1, rest) => Some(rest.iter().map(|&b| b as char).collect()),
        (0, rest) => {
            let units: Vec<u16> = rest.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            String::from_utf16(&units).ok()
        }
        _ => None,
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        if entry.file_name() == "LOCK" {
            continue;
        }
        fs::copy(entry.path(), to.join(entry.file_name()))?;
    }
    Ok(())
}

/// Reads `scribe_*` keys the Electron app stored for its file:// page.
pub fn electron_local_storage() -> Map<String, Value> {
    let mut found = Map::new();
    let source = paths::data_dir().join("Local Storage/leveldb");
    if !source.exists() {
        return found;
    }
    // Work on a copy: the database may be locked or mid-write.
    let copy = std::env::temp_dir().join(format!("scribe-ls-{}", uuid::Uuid::new_v4()));
    if copy_dir(&source, &copy).is_err() {
        return found;
    }
    let mut options = rusty_leveldb::Options::default();
    options.create_if_missing = false;
    if let Ok(mut db) = rusty_leveldb::DB::open(&copy, options) {
        if let Ok(mut iter) = db.new_iter() {
            use rusty_leveldb::LdbIterator;
            let (mut key, mut value) = (vec![], vec![]);
            while iter.advance() {
                if !iter.current(&mut key, &mut value) {
                    continue;
                }
                // "_" + origin + "\0" + encoded key
                let Some(split) = key.iter().position(|&b| b == 0) else { continue };
                if !key.starts_with(b"_file://") {
                    continue;
                }
                let (Some(name), Some(text)) = (decode(&key[split + 1..]), decode(&value)) else { continue };
                if name.starts_with("scribe_") {
                    found.insert(name, Value::String(text));
                }
            }
        }
    }
    let _ = fs::remove_dir_all(&copy);
    found
}

/// A script that copies those settings into the page's storage before it starts,
/// once per profile. Empty when there's nothing to bring over.
pub fn init_script() -> String {
    let marker = paths::data_dir().join("electron-settings-migrated.json");
    let values = match paths::read_json(&marker) {
        Some(Value::Object(saved)) => saved,
        _ => {
            let values = electron_local_storage();
            let _ = paths::write_json(&marker, &Value::Object(values.clone()));
            values
        }
    };
    if values.is_empty() {
        return String::new();
    }
    format!(
        "(function(){{try{{if(localStorage.getItem('scribe_migrated_from_electron'))return;var v={};for(var k in v)if(localStorage.getItem(k)===null)localStorage.setItem(k,v[k]);localStorage.setItem('scribe_migrated_from_electron','1');}}catch(e){{}}}})();",
        Value::Object(values)
    )
}
