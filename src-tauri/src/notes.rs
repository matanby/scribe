//! Notes on disk: the folder tree, reading and saving notes, files and folders, trash,
//! attachments and search. Notes stay plain Markdown files; attachments live in the
//! notes folder's `assets` directory and are linked by paths relative to each note.

use crate::history;
use crate::paths;
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub type Result<T> = std::result::Result<T, String>;

pub fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub const ASSET_SCHEME: &str = "scribe-asset";
pub const ASSETS_DIR_NAME: &str = "assets";
const SELF_WRITE_TTL: Duration = Duration::from_secs(8);
const MAX_CACHE_ENTRIES: usize = 2000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub title: String,
    pub snippet: String,
    pub folder: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_folder: Option<bool>,
    pub modified_at: f64,
    pub created_at: f64,
    pub frontmatter: Value,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FolderNode {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub note_count: usize,
    pub children: Vec<FolderNode>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NotesTree {
    pub root_path: String,
    pub folders: Vec<FolderNode>,
    pub all_notes: Vec<NoteMeta>,
    pub trash_notes: Vec<NoteMeta>,
    pub trash_count: usize,
}

// ---------------------------------------------------------------------------
// Paths

/// Lexically resolves a path (no symlinks), like Node's path.resolve.
pub fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Guards against the page asking for files outside the folder the user opened.
pub fn assert_inside_root(root: &Path, target: &Path) -> Result<PathBuf> {
    let root = normalize(root);
    let resolved = normalize(target);
    if resolved == root || resolved.starts_with(&root) {
        Ok(resolved)
    } else {
        Err(format!("Refusing to operate on a path outside the notes folder: {}", target.display()))
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn ms(time: std::io::Result<SystemTime>) -> f64 {
    time.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn stats(path: &Path) -> Result<(f64, f64, u64)> {
    let meta = fs::metadata(path).map_err(err)?;
    let modified = ms(meta.modified());
    let created = ms(meta.created());
    Ok((modified, if created > 0.0 { created } else { modified }, meta.len()))
}

pub fn now_ms() -> f64 {
    ms(Ok(SystemTime::now()))
}

fn relative_folder(root: &Path, file: &Path) -> String {
    let dir = file.parent().unwrap_or(root);
    match normalize(dir).strip_prefix(normalize(root)) {
        Ok(rel) if rel.as_os_str().is_empty() => "/".into(),
        Ok(rel) => rel.to_string_lossy().into_owned(),
        Err(_) => "/".into(),
    }
}

/// Node's path.relative for absolute, normalized paths.
fn relative_path(from: &Path, to: &Path) -> String {
    let (from, to) = (normalize(from), normalize(to));
    let from: Vec<_> = from.components().collect();
    let to: Vec<_> = to.components().collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<String> = Vec::new();
    for _ in common..from.len() {
        parts.push("..".into());
    }
    for component in &to[common..] {
        parts.push(component.as_os_str().to_string_lossy().into_owned());
    }
    parts.join("/")
}

pub fn sanitize_file_name(name: &str) -> String {
    static BAD: OnceLock<Regex> = OnceLock::new();
    static SPACE: OnceLock<Regex> = OnceLock::new();
    let replaced = BAD.get_or_init(|| Regex::new(r#"[/\\?%*:|"<>]"#).unwrap()).replace_all(name, "-");
    let collapsed = SPACE.get_or_init(|| Regex::new(r"\s+").unwrap()).replace_all(&replaced, " ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() { "Untitled Note".into() } else { trimmed.into() }
}

fn sanitize_folder_name(name: &str, fallback: &str) -> String {
    static BAD: OnceLock<Regex> = OnceLock::new();
    let replaced = BAD.get_or_init(|| Regex::new(r#"[/\\?%*:|"<>]"#).unwrap()).replace_all(name, "-");
    let trimmed = replaced.trim();
    if trimmed.is_empty() { fallback.into() } else { trimmed.into() }
}

fn split_ext(file_name: &str) -> (String, String) {
    match file_name.rfind('.') {
        Some(i) if i > 0 => (file_name[..i].into(), file_name[i..].into()),
        _ => (file_name.into(), String::new()),
    }
}

pub fn unique_target(dir: &Path, file_name: &str) -> PathBuf {
    let (base, ext) = split_ext(file_name);
    let mut target = dir.join(file_name);
    let mut counter = 1;
    while target.exists() || fs::symlink_metadata(&target).is_ok() {
        target = dir.join(format!("{base} {counter}{ext}"));
        counter += 1;
    }
    target
}

fn title_from_file_name(name: &str) -> String {
    static EXT: OnceLock<Regex> = OnceLock::new();
    EXT.get_or_init(|| Regex::new(r"(?i)\.(md|markdown)$").unwrap()).replace(name, "").into_owned()
}

// ---------------------------------------------------------------------------
// Frontmatter and snippets

/// Splits a note into its verbatim frontmatter block and its body.
pub fn split_frontmatter(raw: &str) -> (&str, &str) {
    static BLOCK: OnceLock<Regex> = OnceLock::new();
    let re = BLOCK.get_or_init(|| Regex::new(r"\A---\r?\n(?s:.*?)\r?\n---[ \t]*(?:\r?\n|\z)").unwrap());
    match re.find(raw) {
        Some(m) => (&raw[..m.end()], &raw[m.end()..]),
        None => ("", raw),
    }
}

/// The body and parsed frontmatter. Malformed YAML still stays out of the body.
pub fn parse_frontmatter(raw: &str) -> (String, Value) {
    let (block, body) = split_frontmatter(raw);
    if block.is_empty() {
        return (raw.to_string(), json!({}));
    }
    let yaml = block.trim_start_matches("---").trim_end();
    let yaml = yaml.strip_suffix("---").unwrap_or(yaml);
    let data = serde_yaml::from_str::<serde_yaml::Value>(yaml)
        .ok()
        .and_then(|v| serde_json::to_value(v).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}));
    // gray-matter drops the newline that follows the closing delimiter, as split does.
    (body.to_string(), data)
}

fn replace_all(text: &str, pattern: &str, replacement: &str) -> String {
    Regex::new(pattern).unwrap().replace_all(text, replacement).into_owned()
}

pub fn clean_snippet(raw: &str) -> String {
    static STEPS: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let steps = STEPS.get_or_init(|| {
        [
            (r"\A---(?s:.*?)---", ""),
            (r"(?i)<br\s*/?>", " "),
            (r"<[^>]*>", ""),
            (r"#+\s+", ""),
            (r"[-*+]\s+\[[ x]\]\s+", ""),
            (r"[-*+]\s+", ""),
            (r"\*\*(.*?)\*\*", "$1"),
            (r"\*(.*?)\*", "$1"),
            (r"`{1,3}.*?`{1,3}", ""),
            (r"\[(.*?)\]\(.*?\)", "$1"),
            (r"\n+", " "),
        ]
        .into_iter()
        .map(|(p, r)| (Regex::new(p).unwrap(), r))
        .collect()
    });
    let mut text = raw.to_string();
    for (re, rep) in steps {
        text = re.replace_all(&text, *rep).into_owned();
    }
    text.trim().chars().take(120).collect()
}

fn word_count(text: &str) -> usize {
    text.split_whitespace().count()
}

// ---------------------------------------------------------------------------
// Attachment links

const URL_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');

pub fn encode_component(s: &str) -> String {
    utf8_percent_encode(s, URL_COMPONENT).to_string()
}

fn decode(s: &str) -> String {
    percent_decode_str(s).decode_utf8().map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string())
}

pub fn to_asset_url(absolute: &Path) -> String {
    let encoded: Vec<String> = absolute.to_string_lossy().split('/').map(encode_component).collect();
    let joined = encoded.join("/");
    format!("{ASSET_SCHEME}://asset{}{}", if joined.starts_with('/') { "" } else { "/" }, joined)
}

pub fn from_asset_url(url: &str) -> Option<PathBuf> {
    let rest = url.strip_prefix(&format!("{ASSET_SCHEME}://"))?;
    let slash = rest.find('/')?;
    let path = &rest[slash..];
    let path = path.split(['?', '#']).next().unwrap_or(path);
    percent_decode_str(path).decode_utf8().ok().map(|p| PathBuf::from(p.into_owned()))
}

fn image_reference() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(!?\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))|(<(?:img\b[^>]*?\ssrc|a\b[^>]*?\shref)=")([^"]+)(")"#).unwrap())
}

pub fn rewrite_image_references(markdown: &str, mut rewrite: impl FnMut(&str) -> String) -> String {
    image_reference()
        .replace_all(markdown, |caps: &regex::Captures| {
            if let Some(open) = caps.get(1) {
                format!("{}{}{}", open.as_str(), rewrite(&caps[2]), &caps[3])
            } else {
                format!("{}{}{}", &caps[4], rewrite(&caps[5]), &caps[6])
            }
        })
        .into_owned()
}

fn is_external_reference(src: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^(?:[a-z][a-z0-9+.-]*:|#)").unwrap()).is_match(src)
}

/// Disk form (relative path) to in-app form (asset URL).
pub fn to_display_markdown(markdown: &str, note: &Path) -> String {
    let dir = note.parent().unwrap_or(Path::new("/")).to_path_buf();
    rewrite_image_references(markdown, |src| {
        if is_external_reference(src) || src.starts_with(&format!("{ASSET_SCHEME}://")) {
            return src.to_string();
        }
        to_asset_url(&normalize(&dir.join(decode(src))))
    })
}

/// In-app form (asset URL) to disk form (path relative to the note).
pub fn to_disk_markdown(markdown: &str, note: &Path) -> String {
    let dir = note.parent().unwrap_or(Path::new("/")).to_path_buf();
    rewrite_image_references(markdown, |src| match from_asset_url(src) {
        None => src.to_string(),
        Some(absolute) => relative_path(&dir, &absolute).split('/').map(encode_component).collect::<Vec<_>>().join("/"),
    })
}

fn rebase_image_links(note: &Path, previous_dir: &Path, origin: &str) {
    let Ok(raw) = fs::read_to_string(note) else { return };
    let new_dir = note.parent().unwrap_or(Path::new("/")).to_path_buf();
    if normalize(previous_dir) == normalize(&new_dir) {
        return;
    }
    let rewritten = rewrite_image_references(&raw, |src| {
        if is_external_reference(src) || src.starts_with('/') {
            return src.to_string();
        }
        let absolute = normalize(&previous_dir.join(decode(src)));
        relative_path(&new_dir, &absolute).split('/').map(encode_component).collect::<Vec<_>>().join("/")
    });
    if rewritten != raw {
        mark_self_write(note, &rewritten, origin);
        if fs::write(note, &rewritten).is_ok() {
            invalidate(&[note]);
        }
    }
}

// ---------------------------------------------------------------------------
// Our own writes: the watcher must not report them back as outside edits.

struct SelfWrite {
    hash: String,
    until: Instant,
    origin: String,
}
struct SelfOp {
    until: Instant,
    origin: String,
}
static SELF_WRITES: OnceLock<Mutex<HashMap<PathBuf, SelfWrite>>> = OnceLock::new();
static SELF_OPS: OnceLock<Mutex<HashMap<PathBuf, SelfOp>>> = OnceLock::new();

fn self_writes() -> &'static Mutex<HashMap<PathBuf, SelfWrite>> {
    SELF_WRITES.get_or_init(Default::default)
}
fn self_ops() -> &'static Mutex<HashMap<PathBuf, SelfOp>> {
    SELF_OPS.get_or_init(Default::default)
}

pub fn hash_content(content: &str) -> String {
    use sha1::{Digest, Sha1};
    hex::encode(Sha1::digest(content.as_bytes()))
}

pub fn mark_self_write(path: &Path, content: &str, origin: &str) {
    self_writes().lock().unwrap().insert(normalize(path), SelfWrite { hash: hash_content(content), until: Instant::now() + SELF_WRITE_TTL, origin: origin.into() });
}

pub fn mark_self_op(origin: &str, paths: &[&Path]) {
    let until = Instant::now() + SELF_WRITE_TTL;
    let mut ops = self_ops().lock().unwrap();
    for path in paths {
        ops.insert(normalize(path), SelfOp { until, origin: origin.into() });
    }
}

/// True when a watcher event in window `watcher` came from that window's own change and
/// carries nothing new. Another window with the same folder open still hears about it.
pub fn is_self_inflicted(watcher: &str, path: &Path, removed: bool) -> bool {
    let now = Instant::now();
    let key = normalize(path);
    {
        let mut ops = self_ops().lock().unwrap();
        ops.retain(|_, op| op.until >= now);
        if ops.get(&key).is_some_and(|op| op.origin == watcher) {
            return true;
        }
    }
    let mut writes = self_writes().lock().unwrap();
    writes.retain(|_, w| w.until >= now);
    let Some(write) = writes.get(&key) else { return false };
    if write.origin != watcher {
        return false;
    }
    if removed {
        return true;
    }
    match fs::read_to_string(path) {
        Ok(current) if hash_content(&current) == write.hash => true,
        Ok(_) => {
            writes.remove(&key);
            false
        }
        Err(_) => false,
    }
}

// ---------------------------------------------------------------------------
// Per-file locks: a read right after a save always sees that save.

static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();

pub fn with_file_lock<T>(path: &Path, action: impl FnOnce() -> T) -> T {
    let lock = LOCKS.get_or_init(Default::default).lock().unwrap().entry(normalize(path)).or_default().clone();
    let _guard = lock.lock().unwrap_or_else(|poison| poison.into_inner());
    action()
}

// ---------------------------------------------------------------------------
// Snippet cache, persisted per notes folder so cold launches skip reading every note.

#[derive(Clone, serde::Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Derived {
    snippet: String,
    frontmatter: Value,
    mtime_ms: f64,
    size: u64,
}

#[derive(Default)]
struct Caches {
    derived: HashMap<PathBuf, Derived>,
    order: Vec<PathBuf>,
    bodies: HashMap<PathBuf, (f64, String)>,
    loaded_roots: Vec<PathBuf>,
}
static CACHES: OnceLock<Mutex<Caches>> = OnceLock::new();
fn caches() -> std::sync::MutexGuard<'static, Caches> {
    CACHES.get_or_init(Default::default).lock().unwrap()
}

fn index_path(root: &Path) -> PathBuf {
    paths::data_dir().join(format!("note-index-{}.json", hash_content(&normalize(root).to_string_lossy())))
}

fn load_index(root: &Path) {
    let mut c = caches();
    if c.loaded_roots.iter().any(|r| r == root) {
        return;
    }
    c.loaded_roots.push(root.to_path_buf());
    let Ok(text) = fs::read_to_string(index_path(root)) else { return };
    let Ok(saved) = serde_json::from_str::<Value>(&text) else { return };
    if saved["version"] != 1 {
        return;
    }
    let Some(entries) = saved["entries"].as_array() else { return };
    for entry in entries.iter().rev().take(MAX_CACHE_ENTRIES) {
        let (Some(path), Ok(data)) = (entry[0].as_str(), serde_json::from_value::<Derived>(entry[1].clone())) else { continue };
        let path = PathBuf::from(path);
        if !path.starts_with(root) || c.derived.contains_key(&path) {
            continue;
        }
        c.order.push(path.clone());
        c.derived.insert(path, data);
    }
}

fn save_index(root: &Path) {
    let entries: Vec<Value> = {
        let c = caches();
        c.derived.iter().filter(|(p, _)| p.starts_with(root)).map(|(p, d)| json!([p, d])).collect()
    };
    let destination = index_path(root);
    let temporary = destination.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let _ = fs::create_dir_all(paths::data_dir());
    if fs::write(&temporary, json!({ "version": 1, "entries": entries }).to_string()).is_ok() {
        if fs::rename(&temporary, &destination).is_err() {
            let _ = fs::remove_file(&temporary);
        }
    }
}

fn derived(path: &Path, mtime: f64, size: u64) -> (String, Value) {
    let key = normalize(path);
    if let Some(d) = caches().derived.get(&key) {
        if d.mtime_ms == mtime && d.size == size {
            return (d.snippet.clone(), d.frontmatter.clone());
        }
    }
    let (snippet, frontmatter) = match fs::read_to_string(path) {
        Ok(raw) => {
            let (content, data) = parse_frontmatter(&raw);
            (clean_snippet(&content), data)
        }
        Err(_) => (String::new(), json!({})),
    };
    let mut c = caches();
    if !c.derived.contains_key(&key) {
        c.order.push(key.clone());
    }
    c.derived.insert(key, Derived { snippet: snippet.clone(), frontmatter: frontmatter.clone(), mtime_ms: mtime, size });
    while c.order.len() > MAX_CACHE_ENTRIES {
        let oldest = c.order.remove(0);
        c.derived.remove(&oldest);
    }
    (snippet, frontmatter)
}

pub fn invalidate(paths: &[&Path]) {
    let mut c = caches();
    for path in paths {
        let key = normalize(path);
        c.derived.remove(&key);
        c.bodies.remove(&key);
    }
}

fn clear_derived() {
    let mut c = caches();
    c.derived.clear();
    c.order.clear();
}

fn body_of(path: &Path, modified: f64) -> Option<String> {
    let key = normalize(path);
    if let Some((mtime, text)) = caches().bodies.get(&key) {
        if *mtime == modified {
            return Some(text.clone());
        }
    }
    let raw = fs::read_to_string(path).ok()?;
    let (body, _) = parse_frontmatter(&raw);
    let (mtime, _, _) = stats(path).ok()?;
    let mut c = caches();
    if c.bodies.len() >= MAX_CACHE_ENTRIES {
        c.bodies.clear();
    }
    c.bodies.insert(key, (mtime, body.clone()));
    Some(body)
}

// ---------------------------------------------------------------------------
// Tree

fn note_meta(root: &Path, path: &Path, folder: String) -> Result<NoteMeta> {
    let (modified, created, size) = stats(path)?;
    let (snippet, frontmatter) = derived(path, modified, size);
    let name = file_name(path);
    Ok(NoteMeta {
        id: path.to_string_lossy().into(),
        file_path: path.to_string_lossy().into(),
        title: title_from_file_name(&name),
        file_name: name,
        snippet,
        folder: if folder.is_empty() { relative_folder(root, path) } else { folder },
        is_folder: None,
        modified_at: modified,
        created_at: created,
        frontmatter,
    })
}

fn scan_dir(root: &Path, dir: &Path, relative: &str, notes: &mut Vec<NoteMeta>) -> FolderNode {
    let mut children = Vec::new();
    let mut count = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') || (relative.is_empty() && kind.is_dir() && name == ASSETS_DIR_NAME) {
                continue;
            }
            let path = entry.path();
            let rel = if relative.is_empty() { name.clone() } else { format!("{relative}/{name}") };
            let is_dir = kind.is_dir() || (kind.is_symlink() && path.is_dir());
            if is_dir {
                let sub = scan_dir(root, &path, &rel, notes);
                count += sub.note_count;
                children.push(sub);
            } else if name.to_lowercase().ends_with(".md") && path.is_file() {
                let folder = if relative.is_empty() { "/".to_string() } else { relative.to_string() };
                if let Ok(meta) = note_meta(root, &path, folder) {
                    notes.push(meta);
                    count += 1;
                }
            }
        }
    }
    children.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.name.cmp(&b.name)));
    FolderNode {
        name: if relative.is_empty() { "Notes".into() } else { file_name(dir) },
        path: dir.to_string_lossy().into(),
        relative_path: relative.into(),
        note_count: count,
        children,
    }
}

fn count_markdown(dir: &Path) -> usize {
    let mut count = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            if path.is_dir() {
                count += count_markdown(&path);
            } else if name.to_lowercase().ends_with(".md") {
                count += 1;
            }
        }
    }
    count
}

fn sort_notes(notes: &mut [NoteMeta]) {
    notes.sort_by(|a, b| b.modified_at.partial_cmp(&a.modified_at).unwrap_or(std::cmp::Ordering::Equal).then(a.file_path.cmp(&b.file_path)));
}

pub fn read_all_notes_tree(root: &Path) -> NotesTree {
    load_index(root);
    let mut all = Vec::new();
    let folder = scan_dir(root, root, "", &mut all);
    let mut trash = Vec::new();
    let trash_dir = trash_dir(root);
    if let Ok(entries) = fs::read_dir(&trash_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            if path.is_dir() {
                if let Ok((modified, created, _)) = stats(&path) {
                    let contained = count_markdown(&path);
                    trash.push(NoteMeta {
                        id: path.to_string_lossy().into(),
                        file_path: path.to_string_lossy().into(),
                        file_name: name.clone(),
                        title: name,
                        snippet: format!("Folder — {contained} note{}", if contained == 1 { "" } else { "s" }),
                        folder: "Trash".into(),
                        is_folder: Some(true),
                        modified_at: modified,
                        created_at: created,
                        frontmatter: json!({}),
                    });
                }
            } else if name.to_lowercase().ends_with(".md") {
                if let Ok(meta) = note_meta(root, &path, "Trash".into()) {
                    trash.push(meta);
                }
            }
        }
    }
    sort_notes(&mut all);
    sort_notes(&mut trash);
    let root_owned = root.to_path_buf();
    std::thread::spawn(move || save_index(&root_owned));
    NotesTree { root_path: root.to_string_lossy().into(), folders: vec![folder], trash_count: trash.len(), all_notes: all, trash_notes: trash }
}

/// A document window lists exactly one file, hidden Markdown files included.
pub fn read_single_note_tree(file: &Path, root: &Path) -> NotesTree {
    let mut tree = NotesTree { root_path: root.to_string_lossy().into(), folders: vec![], all_notes: vec![], trash_notes: vec![], trash_count: 0 };
    if let Ok(meta) = note_meta(root, file, "/".into()) {
        tree.all_notes.push(meta);
    }
    tree
}

// ---------------------------------------------------------------------------
// Reading and saving

pub fn read_note(path: &Path) -> Result<Value> {
    let raw = fs::read_to_string(path).map_err(err)?;
    let (content, data) = parse_frontmatter(&raw);
    Ok(json!({ "markdown": to_display_markdown(&content, path), "frontmatter": data }))
}

pub fn save_note(path: &Path, markdown: &str, origin: &str, expected: Option<&str>) -> Result<Value> {
    if !path.exists() {
        return Err(format!("Note no longer exists at {}; save discarded", path.display()));
    }
    let existing = fs::read_to_string(path).map_err(err)?;
    let current = to_display_markdown(&parse_frontmatter(&existing).0, path);
    if let Some(expected) = expected {
        if current != expected {
            return Ok(json!({ "conflict": true, "markdown": current }));
        }
    }
    let (block, _) = split_frontmatter(&existing);
    let body = to_disk_markdown(markdown, path);
    let content = format!("{block}{body}");
    if existing == content {
        return Ok(json!({ "conflict": false, "markdown": current, "snippet": clean_snippet(&parse_frontmatter(&existing).0) }));
    }
    let (mtime, _, _) = stats(path)?;
    history::checkpoint(path, &existing, mtime, false)?;
    let latest = fs::read_to_string(path).map_err(err)?;
    if latest != existing {
        return Ok(json!({ "conflict": true, "markdown": to_display_markdown(&parse_frontmatter(&latest).0, path) }));
    }
    mark_self_write(path, &content, origin);
    fs::write(path, &content).map_err(err)?;
    invalidate(&[path]);
    let saved = parse_frontmatter(&content).0;
    Ok(json!({ "conflict": false, "markdown": to_display_markdown(&saved, path), "snippet": clean_snippet(&saved) }))
}

fn fresh_meta(root: &Path, path: &Path) -> Result<NoteMeta> {
    let raw = fs::read_to_string(path).map_err(err)?;
    let (content, data) = parse_frontmatter(&raw);
    let (modified, created, _) = stats(path)?;
    let name = file_name(path);
    Ok(NoteMeta {
        id: path.to_string_lossy().into(),
        file_path: path.to_string_lossy().into(),
        title: title_from_file_name(&name),
        file_name: name,
        snippet: clean_snippet(&content),
        folder: relative_folder(root, path),
        is_folder: None,
        modified_at: modified,
        created_at: created,
        frontmatter: data,
    })
}

pub fn create_note(root: &Path, folder: &Path, title: Option<&str>, content: Option<&str>, origin: &str) -> Result<NoteMeta> {
    let title = sanitize_file_name(title.unwrap_or("Untitled Note"));
    let path = unique_target(folder, &format!("{title}.md"));
    let content = content.unwrap_or("");
    mark_self_write(&path, content, origin);
    fs::write(&path, content).map_err(err)?;
    fresh_meta(root, &path)
}

pub fn rename_note(root: &Path, path: &Path, new_title: &str, origin: &str) -> Result<NoteMeta> {
    let dir = path.parent().ok_or("Invalid note path")?;
    let (_, ext) = split_ext(&file_name(path));
    let ext = if ext.is_empty() { ".md".to_string() } else { ext };
    let title = sanitize_file_name(new_title);
    let mut target = dir.join(format!("{title}{ext}"));
    if normalize(path) != normalize(&target) {
        // A case-only rename is the same file on macOS; rename it in place.
        let case_only = file_name(path).to_lowercase() == file_name(&target).to_lowercase();
        if !case_only {
            target = unique_target(dir, &format!("{title}{ext}"));
        }
        mark_self_op(origin, &[path, &target]);
        fs::rename(path, &target).map_err(err)?;
        history::remap(path, &target)?;
        invalidate(&[path]);
    }
    fresh_meta(root, &target)
}

pub fn move_note(root: &Path, path: &Path, target_folder: &Path, origin: &str) -> Result<NoteMeta> {
    let name = file_name(path);
    let mut target = target_folder.join(&name);
    if normalize(path) != normalize(&target) {
        target = unique_target(target_folder, &name);
        mark_self_op(origin, &[path, &target]);
        fs::rename(path, &target).map_err(err)?;
        history::remap(path, &target)?;
        invalidate(&[path]);
        rebase_image_links(&target, path.parent().unwrap_or(root), origin);
    }
    fresh_meta(root, &target)
}

pub fn duplicate_note(root: &Path, path: &Path, origin: &str) -> Result<NoteMeta> {
    let dir = path.parent().ok_or("Invalid note path")?;
    let (base, ext) = split_ext(&file_name(path));
    let ext = if ext.is_empty() { ".md".to_string() } else { ext };
    let target = unique_target(dir, &format!("{base} copy{ext}"));
    let raw = fs::read_to_string(path).map_err(err)?;
    mark_self_write(&target, &raw, origin);
    fs::write(&target, &raw).map_err(err)?;
    fresh_meta(root, &target)
}

// ---------------------------------------------------------------------------
// Trash: a flat folder; an index remembers where each item came from.

pub fn trash_dir(root: &Path) -> PathBuf {
    let dir = root.join(".trash");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn trash_index_path(root: &Path) -> PathBuf {
    trash_dir(root).join(".scribe-trash.json")
}

fn read_trash_index(root: &Path) -> Map<String, Value> {
    fs::read_to_string(trash_index_path(root))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_trash_index(root: &Path, index: &Map<String, Value>) {
    let _ = fs::write(trash_index_path(root), serde_json::to_string_pretty(index).unwrap_or_default());
}

pub fn move_to_trash(path: &Path, root: &Path, origin: &str) -> Result<String> {
    let trash = trash_dir(root);
    let target = unique_target(&trash, &file_name(path));
    mark_self_op(origin, &[path, &target]);
    fs::rename(path, &target).map_err(err)?;
    history::remap(path, &target)?;
    invalidate(&[path]);
    let mut index = read_trash_index(root);
    index.insert(file_name(&target), json!({ "originalPath": path, "deletedAt": now_ms() as i64 }));
    write_trash_index(root, &index);
    Ok(target.to_string_lossy().into())
}

pub fn restore_from_trash(path: &Path, root: &Path, origin: &str) -> Result<String> {
    let trashed = file_name(path);
    let mut index = read_trash_index(root);
    let original = index.get(&trashed).and_then(|r| r["originalPath"].as_str()).map(PathBuf::from);
    let mut target_dir = root.to_path_buf();
    if let Some(original) = &original {
        if let Some(dir) = original.parent() {
            if assert_inside_root(root, dir).is_ok() && fs::create_dir_all(dir).is_ok() {
                target_dir = dir.to_path_buf();
            }
        }
    }
    let desired = original.as_ref().map(|p| file_name(p)).unwrap_or(trashed.clone());
    let target = unique_target(&target_dir, &desired);
    mark_self_op(origin, &[path, &target]);
    fs::rename(path, &target).map_err(err)?;
    history::remap(path, &target)?;
    invalidate(&[path]);
    if index.remove(&trashed).is_some() {
        write_trash_index(root, &index);
    }
    Ok(target.to_string_lossy().into())
}

fn remove_any(path: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

pub fn permanent_delete(path: &Path, root: &Path, origin: &str) -> Result<()> {
    mark_self_op(origin, &[path]);
    history::forget(path)?;
    remove_any(path).map_err(err)?;
    invalidate(&[path]);
    let mut index = read_trash_index(root);
    if index.remove(&file_name(path)).is_some() {
        write_trash_index(root, &index);
    }
    Ok(())
}

pub fn empty_trash(root: &Path, origin: &str) -> Result<()> {
    let trash = trash_dir(root);
    for entry in fs::read_dir(&trash).map_err(err)?.flatten() {
        if entry.file_name() == ".scribe-trash.json" {
            continue;
        }
        let target = entry.path();
        mark_self_op(origin, &[&target]);
        history::forget(&target)?;
        remove_any(&target).map_err(err)?;
        invalidate(&[&target]);
    }
    write_trash_index(root, &Map::new());
    Ok(())
}

// ---------------------------------------------------------------------------
// Folders

pub fn create_folder(parent: &Path, name: &str, origin: &str) -> Result<String> {
    let target = unique_target(parent, &sanitize_folder_name(name, "New Folder"));
    mark_self_op(origin, &[&target]);
    fs::create_dir_all(&target).map_err(err)?;
    Ok(target.to_string_lossy().into())
}

pub fn rename_folder(folder: &Path, new_name: &str, origin: &str) -> Result<String> {
    let parent = folder.parent().ok_or("Invalid folder")?;
    let name = sanitize_folder_name(new_name, "Folder");
    let mut target = parent.join(&name);
    if normalize(folder) != normalize(&target) {
        if file_name(folder).to_lowercase() != name.to_lowercase() {
            target = unique_target(parent, &name);
        }
        mark_self_op(origin, &[folder, &target]);
        fs::rename(folder, &target).map_err(err)?;
        history::remap(folder, &target)?;
        clear_derived();
    }
    Ok(target.to_string_lossy().into())
}

pub fn delete_folder(folder: &Path, root: &Path, origin: &str) -> Result<()> {
    let trash = trash_dir(root);
    let target = unique_target(&trash, &file_name(folder));
    mark_self_op(origin, &[folder, &target]);
    fs::rename(folder, &target).map_err(err)?;
    history::remap(folder, &target)?;
    clear_derived();
    let mut index = read_trash_index(root);
    index.insert(file_name(&target), json!({ "originalPath": folder, "deletedAt": now_ms() as i64 }));
    write_trash_index(root, &index);
    Ok(())
}

// ---------------------------------------------------------------------------
// Attachments

pub fn save_attachment(root: &Path, file_name_in: &str, data: &[u8], origin: &str) -> Result<Value> {
    let assets = root.join(ASSETS_DIR_NAME);
    fs::create_dir_all(&assets).map_err(err)?;
    let base_name = Path::new(file_name_in).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let (base, ext) = split_ext(&base_name);
    let base = {
        let clean = sanitize_file_name(&base);
        if base.trim().is_empty() { "image".to_string() } else { clean }
    };
    let stamp = today();
    let target = unique_target(&assets, &format!("{stamp}-{base}{ext}"));
    mark_self_op(origin, &[&target]);
    fs::write(&target, data).map_err(err)?;
    Ok(json!({ "absolutePath": target, "assetUrl": to_asset_url(&target) }))
}

/// Today's date as YYYY-MM-DD (UTC, like toISOString).
fn today() -> String {
    let days = (SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() / 86400) as i64;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

// ---------------------------------------------------------------------------
// Search

pub fn search_notes(root: &Path, query: &str) -> Vec<String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return vec![];
    }
    let tree = read_all_notes_tree(root);
    let mut matches = Vec::new();
    for note in tree.all_notes.iter().chain(&tree.trash_notes) {
        if note.title.to_lowercase().contains(&needle) {
            matches.push(note.file_path.clone());
            continue;
        }
        if body_of(Path::new(&note.file_path), note.modified_at).is_some_and(|body| body.to_lowercase().contains(&needle)) {
            matches.push(note.file_path.clone());
        }
    }
    matches
}

pub fn search_excerpts(root: &Path, query: &str) -> Vec<Value> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return vec![];
    }
    let tree = read_all_notes_tree(root);
    let mut results = Vec::new();
    for note in tree.all_notes.iter().chain(&tree.trash_notes).filter(|n| n.is_folder != Some(true)) {
        let Some(body) = body_of(Path::new(&note.file_path), note.modified_at) else { continue };
        let mut text = replace_all(&body, r"<[^>]*>", "");
        text = replace_all(&text, r"!\[[^\]]*\]\([^)]+\)", "");
        text = replace_all(&text, r"\[([^\]]+)\]\([^)]+\)", "$1");
        text = replace_all(&text, r"(?m)^\s{0,3}(?:#{1,6} |[-*+] (?:\[[ x]\] )?)", "");
        text = replace_all(&text, r"\*\*(.*?)\*\*", "$1");
        text = replace_all(&text, r"`([^`]+)`", "$1");
        text = replace_all(&text, r"\s+", " ");
        let chars: Vec<char> = text.chars().collect();
        let lower: Vec<char> = text.to_lowercase().chars().collect();
        let needle_chars: Vec<char> = needle.chars().collect();
        let index = if lower.len() == chars.len() {
            lower.windows(needle_chars.len().max(1)).position(|w| w == needle_chars.as_slice())
        } else {
            text.to_lowercase().find(&needle).map(|b| text.to_lowercase()[..b].chars().count())
        };
        if index.is_none() && !note.title.to_lowercase().contains(&needle) {
            continue;
        }
        let (start, end) = match index {
            None => (0, chars.len().min(160)),
            Some(i) => (i.saturating_sub(65), chars.len().min(i + needle_chars.len() + 95)),
        };
        let slice: String = chars[start..end].iter().collect();
        results.push(json!({
            "filePath": note.file_path,
            "excerpt": format!("{}{}{}", if start > 0 { "…" } else { "" }, slice, if end < chars.len() { "…" } else { "" }),
        }));
    }
    results
}

// ---------------------------------------------------------------------------
// Version history in the editor's form

pub fn list_versions(path: &Path) -> Result<Vec<Value>> {
    let mut versions = history::read(path)?;
    versions.reverse();
    Ok(versions
        .into_iter()
        .map(|v| {
            let (content, _) = parse_frontmatter(&v.raw);
            json!({ "id": v.id, "savedAt": v.saved_at, "excerpt": clean_snippet(&content), "wordCount": word_count(&content) })
        })
        .collect())
}

pub fn preview_version(path: &Path, id: &str) -> Result<String> {
    let version = history::read(path)?.into_iter().find(|v| v.id == id).ok_or("This version is no longer available.")?;
    Ok(to_display_markdown(&parse_frontmatter(&version.raw).0, Path::new(&version.source_path)))
}

pub fn restore_version(path: &Path, id: &str, origin: &str) -> Result<()> {
    let version = history::read(path)?.into_iter().find(|v| v.id == id).ok_or("This version is no longer available.")?;
    let current = fs::read_to_string(path).map_err(err)?;
    let (mtime, _, _) = stats(path)?;
    history::checkpoint(path, &current, mtime, true)?;
    let raw = to_disk_markdown(&to_display_markdown(&version.raw, Path::new(&version.source_path)), path);
    mark_self_write(path, &raw, origin);
    fs::write(path, &raw).map_err(err)?;
    invalidate(&[path]);
    Ok(())
}

#[cfg(test)]
#[path = "notes_tests.rs"]
mod scenarios;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frontmatter_is_kept_verbatim_and_parsed() {
        let raw = "---\npinned: true\n# comment\n---\nBody\n";
        let (block, body) = split_frontmatter(raw);
        assert_eq!(block, "---\npinned: true\n# comment\n---\n");
        assert_eq!(body, "Body\n");
        assert_eq!(parse_frontmatter(raw).1["pinned"], json!(true));
        assert_eq!(parse_frontmatter("---\n: [bad\n---\nBody").0, "Body");
    }

    #[test]
    fn asset_links_round_trip() {
        let note = Path::new("/notes/Work/Plan.md");
        let disk = "![a](../assets/2026-01-01-my%20pic.png) and ![b](https://x.y/z.png)";
        let display = to_display_markdown(disk, note);
        assert_eq!(display, "![a](scribe-asset://asset/notes/assets/2026-01-01-my%20pic.png) and ![b](https://x.y/z.png)");
        assert_eq!(to_disk_markdown(&display, note), disk);
        assert_eq!(from_asset_url("scribe-asset://asset/notes/a%20b.png"), Some(PathBuf::from("/notes/a b.png")));
    }

    #[test]
    fn hebrew_paths_encode_like_encode_uri_component() {
        let url = to_asset_url(Path::new("/n/assets/תמונה (1).png"));
        assert_eq!(url, "scribe-asset://asset/n/assets/%D7%AA%D7%9E%D7%95%D7%A0%D7%94%20(1).png");
        assert_eq!(from_asset_url(&url), Some(PathBuf::from("/n/assets/תמונה (1).png")));
    }

    #[test]
    fn snippets_match_the_list_preview() {
        assert_eq!(clean_snippet("# Title\n\n- [ ] task **bold**, [link](x)"), "Title task bold, link");
    }

    #[test]
    fn inside_root_check() {
        assert!(assert_inside_root(Path::new("/a/b"), Path::new("/a/b/c.md")).is_ok());
        assert!(assert_inside_root(Path::new("/a/b"), Path::new("/a/b/../c.md")).is_err());
        assert!(assert_inside_root(Path::new("/a/b"), Path::new("/a/bc/d.md")).is_err());
    }

    #[test]
    fn note_lifecycle() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let note = create_note(root, root, Some("Hello: World"), Some("hi"), "w1").unwrap();
        assert_eq!(note.file_name, "Hello- World.md");
        let renamed = rename_note(root, Path::new(&note.file_path), "Renamed", "w1").unwrap();
        assert!(Path::new(&renamed.file_path).exists());
        fs::create_dir(root.join("Sub")).unwrap();
        let moved = move_note(root, Path::new(&renamed.file_path), &root.join("Sub"), "w1").unwrap();
        assert_eq!(moved.folder, "Sub");
        let trashed = move_to_trash(Path::new(&moved.file_path), root, "w1").unwrap();
        let restored = restore_from_trash(Path::new(&trashed), root, "w1").unwrap();
        assert_eq!(PathBuf::from(&restored), root.join("Sub/Renamed.md"));
        let tree = read_all_notes_tree(root);
        assert_eq!(tree.all_notes.len(), 1);
        assert_eq!(tree.folders[0].children[0].note_count, 1);
    }

    #[test]
    fn save_detects_conflicts_and_keeps_frontmatter() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("n.md");
        fs::write(&path, "---\ntags: [a]\n---\nold").unwrap();
        let result = save_note(&path, "new", "w", Some("someone else's")).unwrap();
        assert_eq!(result["conflict"], json!(true));
        let result = save_note(&path, "new", "w", Some("old")).unwrap();
        assert_eq!(result["conflict"], json!(false));
        assert_eq!(fs::read_to_string(&path).unwrap(), "---\ntags: [a]\n---\nnew");
    }
}
