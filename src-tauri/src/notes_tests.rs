//! End-to-end checks of the notes folder on a real temporary disk folder: what the
//! page relies on when it saves, renames, moves, trashes and attaches.

use super::*;
use std::sync::Once;

/// Keeps version history and caches out of the real settings folder.
fn sandbox() -> tempfile::TempDir {
    static DATA: Once = Once::new();
    DATA.call_once(|| {
        let data = std::env::temp_dir().join(format!("scribe-test-data-{}", std::process::id()));
        std::env::set_var("SCRIBE_DATA_DIR", data);
    });
    tempfile::tempdir().unwrap()
}

#[test]
fn frontmatter_survives_saves_untouched() {
    let dir = sandbox();
    let path = dir.path().join("fm.md");
    fs::write(&path, "---\nzzz: last\n# a comment YAML round-tripping would drop\naaa: first\n---\nbody text\n").unwrap();
    assert_eq!(read_note(&path).unwrap()["markdown"].as_str().unwrap().trim(), "body text");
    save_note(&path, "edited body\n", "w", None).unwrap();
    let after = fs::read_to_string(&path).unwrap();
    assert!(after.contains("# a comment YAML round-tripping would drop"));
    assert!(after.find("zzz: last") < after.find("aaa: first"));
    assert!(after.contains("edited body") && !after.contains("body text"));

    let broken = dir.path().join("broken.md");
    fs::write(&broken, "---\nkey: [unclosed\n---\nreal body\n").unwrap();
    assert_eq!(read_note(&broken).unwrap()["markdown"].as_str().unwrap().trim(), "real body");
    save_note(&broken, "real body edited\n", "w", None).unwrap();
    assert!(fs::read_to_string(&broken).unwrap().contains("key: [unclosed"));
}

#[test]
fn saving_a_vanished_note_does_not_recreate_it() {
    let dir = sandbox();
    let path = dir.path().join("gone.md");
    assert!(save_note(&path, "x", "w", None).is_err());
    assert!(!path.exists());
}

#[test]
fn trash_keeps_same_named_notes_apart_and_restores_to_their_folder() {
    let dir = sandbox();
    let root = dir.path();
    for folder in ["Work", "Personal"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("Same.md"), format!("{} content", folder.to_lowercase())).unwrap();
    }
    let work = move_to_trash(&root.join("Work/Same.md"), root, "w").unwrap();
    move_to_trash(&root.join("Personal/Same.md"), root, "w").unwrap();
    let tree = read_all_notes_tree(root);
    assert_eq!(tree.trash_notes.len(), 2);
    let contents: Vec<String> = tree.trash_notes.iter().map(|n| fs::read_to_string(&n.file_path).unwrap()).collect();
    assert!(contents.iter().any(|c| c.contains("work content")) && contents.iter().any(|c| c.contains("personal content")));
    let restored = restore_from_trash(Path::new(&work), root, "w").unwrap();
    assert_eq!(Path::new(&restored).parent().unwrap(), root.join("Work"));

    fs::create_dir_all(trash_dir(root).join("Old folder")).unwrap();
    empty_trash(root, "w").unwrap();
    let left = fs::read_dir(trash_dir(root)).map(|d| d.flatten().filter(|e| !e.file_name().to_string_lossy().starts_with('.')).count()).unwrap_or(0);
    assert_eq!(left, 0);
}

#[test]
fn notes_report_their_folder_relative_to_the_root() {
    let dir = sandbox();
    let root = dir.path();
    fs::create_dir_all(root.join("Parent/Child")).unwrap();
    let created = create_note(root, &root.join("Parent/Child"), Some("Deep"), None, "w").unwrap();
    assert_eq!(created.folder, "Parent/Child");
    assert_eq!(create_note(root, root, Some("Top"), None, "w").unwrap().folder, "/");
    let renamed = rename_note(root, Path::new(&created.file_path), "Deeper", "w").unwrap();
    assert_eq!(renamed.folder, "Parent/Child");
    let moved = move_note(root, Path::new(&renamed.file_path), &root.join("Parent"), "w").unwrap();
    assert_eq!(moved.folder, "Parent");
    assert_eq!(duplicate_note(root, Path::new(&moved.file_path), "w").unwrap().folder, "Parent");
    let scanned = read_all_notes_tree(root).all_notes.into_iter().find(|n| n.file_path == moved.file_path).unwrap();
    assert_eq!(scanned.folder, "Parent");
}

#[test]
fn names_never_clobber_and_are_sanitized() {
    let dir = sandbox();
    let root = dir.path();
    let first = create_note(root, root, Some("Same"), Some("one"), "w").unwrap();
    let second = create_note(root, root, Some("Same"), Some("two"), "w").unwrap();
    assert_ne!(first.file_path, second.file_path);
    assert_eq!(first.file_name, "Same.md");
    let renamed = rename_note(root, Path::new(&second.file_path), "Same", "w").unwrap();
    assert_eq!(fs::read_to_string(&first.file_path).unwrap().trim(), "one");
    assert_eq!(fs::read_to_string(&renamed.file_path).unwrap().trim(), "two");
    let sanitized = create_note(root, root, Some("a/b:c"), None, "w").unwrap();
    assert!(!sanitized.file_name.contains('/'));
    assert!(Path::new(&sanitized.file_path).parent() == Some(root));
}

#[test]
fn a_rename_that_only_changes_case_keeps_one_file() {
    let dir = sandbox();
    let root = dir.path();
    let note = create_note(root, root, Some("hebrew"), Some("x"), "w").unwrap();
    let renamed = rename_note(root, Path::new(&note.file_path), "Hebrew", "w").unwrap();
    assert_eq!(renamed.file_name, "Hebrew.md");
    assert_eq!(read_all_notes_tree(root).all_notes.len(), 1);
}

#[test]
fn own_writes_are_not_reported_back_to_the_same_window() {
    let dir = sandbox();
    let path = dir.path().join("echo.md");
    fs::write(&path, "a").unwrap();
    save_note(&path, "b", "window-a", None).unwrap();
    assert!(is_self_inflicted("window-a", &path, false));
    assert!(!is_self_inflicted("window-b", &path, false));
    fs::write(&path, "changed elsewhere").unwrap();
    assert!(!is_self_inflicted("window-a", &path, false));
}

#[test]
fn a_read_right_after_a_save_sees_it() {
    let dir = sandbox();
    let path = dir.path().join("order.md");
    fs::write(&path, "old").unwrap();
    let writer = {
        let path = path.clone();
        std::thread::spawn(move || with_file_lock(&path, || save_note(&path, "flushed content", "w", None).unwrap()))
    };
    writer.join().unwrap();
    let read = with_file_lock(&path, || read_note(&path).unwrap());
    assert_eq!(read["markdown"].as_str().unwrap().trim(), "flushed content");
}

#[test]
fn attachments_live_in_assets_and_links_stay_relative() {
    let dir = sandbox();
    let root = dir.path();
    fs::create_dir(root.join("Folder")).unwrap();
    let note = root.join("Folder/Shot.md");
    fs::write(&note, "").unwrap();
    let png = [0x89u8, 0x50, 0x4e, 0x47, 1, 2, 3];
    let saved = save_attachment(root, "my shot.png", &png, "w").unwrap();
    let absolute = PathBuf::from(saved["absolutePath"].as_str().unwrap());
    assert!(absolute.starts_with(root.join("assets")));
    assert_eq!(fs::read(&absolute).unwrap().len(), png.len());
    let url = saved["assetUrl"].as_str().unwrap();
    assert_eq!(from_asset_url(url), Some(absolute.clone()));

    save_note(&note, &format!("![shot]({url})\n\n![web](https://example.com/x.png) ![old](data:image/png;base64,AAAA)"), "w", None).unwrap();
    let on_disk = fs::read_to_string(&note).unwrap();
    assert!(!on_disk.contains("base64,iV") && !on_disk.contains(root.to_str().unwrap()));
    assert!(on_disk.contains("![shot](../assets/"));
    assert!(on_disk.contains("https://example.com/x.png") && on_disk.contains("data:image/png;base64,AAAA"));
    assert!(read_note(&note).unwrap()["markdown"].as_str().unwrap().contains("scribe-asset://"));

    let moved = move_note(root, &note, root, "w").unwrap();
    assert!(fs::read_to_string(&moved.file_path).unwrap().contains("![shot](assets/"));
    assert!(!read_all_notes_tree(root).folders[0].children.iter().any(|c| c.name == "assets"));
}

#[test]
fn version_history_keeps_and_restores_earlier_text() {
    let dir = sandbox();
    let path = dir.path().join("history.md");
    fs::write(&path, "first draft").unwrap();
    save_note(&path, "second draft", "w", None).unwrap();
    let versions = list_versions(&path).unwrap();
    assert!(!versions.is_empty());
    let id = versions.last().unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(preview_version(&path, &id).unwrap(), "first draft");
    restore_version(&path, &id, "w").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "first draft");
}
