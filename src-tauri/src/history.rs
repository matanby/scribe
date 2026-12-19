//! Local version history, stored in the app's data folder in the same format the
//! Electron app used, so existing history carries over.

use crate::notes::{err, normalize, now_ms, Result};
use crate::paths;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub saved_at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captured_at: Option<f64>,
    pub raw: String,
    pub source_path: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    file_path: String,
    #[serde(default)]
    versions: Vec<Version>,
}

fn directory() -> PathBuf {
    paths::data_dir().join("note-history")
}

fn location(file: &Path) -> PathBuf {
    let key = hex::encode(Sha256::digest(normalize(file).to_string_lossy().as_bytes()));
    directory().join(format!("{key}.json"))
}

pub fn read(file: &Path) -> Result<Vec<Version>> {
    match fs::read_to_string(location(file)) {
        Ok(text) => Ok(serde_json::from_str::<Stored>(&text).map(|s| s.versions).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(err(e)),
    }
}

fn write(file: &Path, versions: &[Version]) -> Result<()> {
    fs::create_dir_all(directory()).map_err(err)?;
    let keep = &versions[versions.len().saturating_sub(100)..];
    let destination = location(file);
    let temporary = destination.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let stored = Stored { file_path: file.to_string_lossy().into(), versions: keep.to_vec() };
    fs::write(&temporary, serde_json::to_string(&stored).map_err(err)?).map_err(err)?;
    fs::rename(&temporary, &destination).map_err(err)
}

/// Keeps the baseline, then one checkpoint per five minutes of changed content.
/// A restore (`force`) always keeps the outgoing version.
pub fn checkpoint(file: &Path, raw: &str, saved_at: f64, force: bool) -> Result<()> {
    let mut versions = read(file)?;
    if let Some(latest) = versions.last() {
        if latest.raw == raw {
            return Ok(());
        }
        if !force && now_ms() - latest.captured_at.unwrap_or(latest.saved_at) < 5.0 * 60_000.0 {
            return Ok(());
        }
    }
    versions.push(Version { id: uuid::Uuid::new_v4().to_string(), saved_at, captured_at: Some(now_ms()), raw: raw.into(), source_path: file.to_string_lossy().into() });
    write(file, &versions)
}

fn stored_entries() -> Result<Vec<(PathBuf, Stored)>> {
    let entries = match fs::read_dir(directory()) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(err(e)),
    };
    Ok(entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str::<Stored>(&t).ok()).map(|s| (p, s)))
        .collect())
}

fn covers(stored: &str, path: &Path) -> Option<String> {
    let base = path.to_string_lossy();
    if stored == base {
        Some(String::new())
    } else {
        stored.strip_prefix(&format!("{base}/")).map(|rest| format!("/{rest}"))
    }
}

/// Moves history along with a renamed or moved note or folder.
pub fn remap(old: &Path, new: &Path) -> Result<()> {
    if old == new {
        return Ok(());
    }
    for (source, stored) in stored_entries()? {
        let Some(rest) = covers(&stored.file_path, old) else { continue };
        let target = PathBuf::from(format!("{}{rest}", new.to_string_lossy()));
        write(&target, &stored.versions)?;
        if location(&target) != source {
            fs::remove_file(&source).map_err(err)?;
        }
    }
    Ok(())
}

pub fn forget(path: &Path) -> Result<()> {
    for (source, stored) in stored_entries()? {
        if covers(&stored.file_path, path).is_some() {
            fs::remove_file(&source).map_err(err)?;
        }
    }
    Ok(())
}
