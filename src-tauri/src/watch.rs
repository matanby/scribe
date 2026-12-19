//! Follows changes other apps (or other Scribe windows) make in a window's notes folder.

use crate::notes;
use notify::event::{EventKind, ModifyKind};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(180);

fn ignored(root: &Path, path: &Path) -> bool {
    match path.strip_prefix(root) {
        Ok(rel) => rel.components().any(|c| {
            let s = c.as_os_str().to_string_lossy();
            s.starts_with('.') || s == "node_modules"
        }),
        Err(_) => true,
    }
}

/// Watches `root`, or just `document` in a single-file window, and sends batched
/// `notes:changed` events to the window `label`. Dropping the watcher stops it.
pub fn start(app: AppHandle, label: String, root: PathBuf, document: Option<PathBuf>) -> Option<RecommendedWatcher> {
    let (tx, rx) = channel::<(PathBuf, bool, bool)>();
    let filter_root = root.clone();
    let only = document.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let (structural, removed_kind) = match event.kind {
            EventKind::Access(_) | EventKind::Modify(ModifyKind::Metadata(_)) | EventKind::Other => return,
            EventKind::Create(_) => (true, false),
            EventKind::Remove(_) => (true, true),
            EventKind::Modify(ModifyKind::Name(_)) => (true, false),
            _ => (false, false),
        };
        for path in event.paths {
            if let Some(only) = &only {
                if notes::normalize(&path) != notes::normalize(only) {
                    continue;
                }
            } else if ignored(&filter_root, &path) {
                continue;
            }
            let removed = removed_kind || !path.exists();
            let _ = tx.send((path, structural || removed, removed));
        }
    })
    .ok()?;
    let target = document.as_ref().and_then(|d| d.parent().map(Path::to_path_buf)).unwrap_or(root.clone());
    let mode = if document.is_some() { RecursiveMode::NonRecursive } else { RecursiveMode::Recursive };
    watcher.watch(&target, mode).ok()?;

    std::thread::spawn(move || {
        let mut pending: HashMap<String, bool> = HashMap::new();
        loop {
            let wait = if pending.is_empty() { Duration::from_secs(3600) } else { DEBOUNCE };
            match rx.recv_timeout(wait) {
                Ok((path, structural, removed)) => {
                    if notes::is_self_inflicted(&label, &path, removed) {
                        continue;
                    }
                    notes::invalidate(&[&path]);
                    let entry = pending.entry(path.to_string_lossy().into_owned()).or_insert(false);
                    *entry = *entry || structural;
                }
                Err(RecvTimeoutError::Timeout) => {
                    if pending.is_empty() {
                        continue;
                    }
                    let batch = std::mem::take(&mut pending);
                    let structural = batch.values().any(|s| *s);
                    let paths: Vec<String> = batch.into_keys().collect();
                    let _ = app.emit_to(label.as_str(), "notes:changed", json!({ "changedPaths": paths, "structural": structural }));
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    Some(watcher)
}
