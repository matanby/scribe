//! The system-wide Quick Capture shortcut: its setting, validation and registration.

use crate::paths;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct CaptureShortcut {
    pub command: bool,
    pub control: bool,
    pub alt: bool,
    pub shift: bool,
    pub key: String,
}

pub fn default_shortcut() -> CaptureShortcut {
    CaptureShortcut { command: cfg!(target_os = "macos"), control: true, alt: true, shift: false, key: "N".into() }
}

pub struct ShortcutSetting {
    pub config: CaptureShortcut,
    pub available: bool,
}

fn location() -> PathBuf {
    paths::data_dir().join("scribe-shortcuts.json")
}

pub fn validate(value: &CaptureShortcut) -> Result<CaptureShortcut, String> {
    if !value.command && !value.control {
        return Err("Include Command or Control in the shortcut.".into());
    }
    let key = value.key.as_str();
    let valid = (key.len() == 1 && key.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()))
        || key == "Space"
        || key.strip_prefix('F').and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (1..=12).contains(&n) && !key[1..].starts_with('0'));
    if !valid {
        return Err("Choose a letter, number, Space, or function key.".into());
    }
    Ok(value.clone())
}

pub fn load() -> ShortcutSetting {
    let config = paths::read_json(&location())
        .and_then(|v| serde_json::from_value::<CaptureShortcut>(v).ok())
        .and_then(|c| validate(&c).ok())
        .unwrap_or_else(default_shortcut);
    ShortcutSetting { config, available: false }
}

/// The accelerator in the form menus and the global shortcut plugin both accept.
pub fn accelerator(config: &CaptureShortcut) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if config.control {
        parts.push("Control");
    }
    if config.alt {
        parts.push("Alt");
    }
    if config.shift {
        parts.push("Shift");
    }
    if config.command {
        let primary = if cfg!(target_os = "macos") { "Command" } else { "Control" };
        if !parts.contains(&primary) {
            parts.push(primary);
        }
    }
    let mut out = parts.join("+");
    out.push('+');
    out.push_str(&config.key);
    out
}

pub fn label(config: &CaptureShortcut) -> String {
    format!(
        "{}{}{}{}{}",
        if config.control { "⌃" } else { "" },
        if config.alt { "⌥" } else { "" },
        if config.shift { "⇧" } else { "" },
        if config.command { "⌘" } else { "" },
        config.key
    )
}

pub fn state_json(setting: &ShortcutSetting) -> Value {
    json!({
        "config": setting.config,
        "defaultConfig": default_shortcut(),
        "available": setting.available,
        "label": label(&setting.config),
        "isMac": cfg!(target_os = "macos"),
    })
}

/// Modifier set plus key, order-free, so "Command+Shift+Z" equals "Shift+CmdOrCtrl+Z".
fn canonical(accelerator: &str) -> String {
    let mut parts: Vec<String> = accelerator
        .split('+')
        .map(|part| {
            let lower = part.to_ascii_lowercase();
            match lower.as_str() {
                "cmdorctrl" | "commandorcontrol" => if cfg!(target_os = "macos") { "command".into() } else { "control".into() },
                "cmd" | "super" => "command".into(),
                "ctrl" => "control".into(),
                "option" => "alt".into(),
                "=" | "equal" => "plus".into(),
                _ => lower,
            }
        })
        .collect();
    parts.sort();
    parts.dedup();
    parts.join("+")
}

fn conflicts_with_menu(accelerator: &str) -> bool {
    let wanted = canonical(accelerator);
    let mut taken: Vec<String> = ["A", "C", "V", "X", "Z", "Y", "Q", "W", "M", "H", "=", "-", "0", "Plus"]
        .iter()
        .map(|k| format!("CmdOrCtrl+{k}"))
        .collect();
    taken.extend(["CmdOrCtrl+Shift+Z".into(), "CmdOrCtrl+Alt+H".into()]);
    taken.extend(crate::menu::ACCELERATORS.iter().map(|s| s.to_string()));
    taken.iter().any(|a| canonical(a) == wanted)
}

fn register(app: &AppHandle, accelerator: &str) -> bool {
    app.global_shortcut()
        .on_shortcut(accelerator, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                crate::open_capture(app);
            }
        })
        .is_ok()
}

pub fn register_current(app: &AppHandle, setting: &mut ShortcutSetting) {
    setting.available = register(app, &accelerator(&setting.config));
}

pub fn update(app: &AppHandle, setting: &mut ShortcutSetting, value: CaptureShortcut) -> Result<Value, String> {
    let config = validate(&value)?;
    let next = accelerator(&config);
    let previous = accelerator(&setting.config);
    if canonical(&next) == canonical(&previous) && setting.available {
        return Ok(state_json(setting));
    }
    if conflicts_with_menu(&next) {
        return Err("Scribe already uses that shortcut. Choose another combination.".into());
    }
    if canonical(&next) != canonical(&previous) && app.global_shortcut().is_registered(next.as_str()) {
        return Err("That shortcut is unavailable. Choose another combination.".into());
    }
    if canonical(&next) != canonical(&previous) || !setting.available {
        if !register(app, &next) {
            return Err("That shortcut is unavailable. Choose another combination.".into());
        }
    }
    if paths::write_json(&location(), &serde_json::to_value(&config).unwrap()).is_err() {
        let _ = app.global_shortcut().unregister(next.as_str());
        return Err("Could not save the shortcut. Please try again.".into());
    }
    if canonical(&next) != canonical(&previous) {
        let _ = app.global_shortcut().unregister(previous.as_str());
    }
    setting.config = config;
    setting.available = true;
    Ok(state_json(setting))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_shortcuts_the_system_can_register() {
        let ok = CaptureShortcut { command: true, control: false, alt: false, shift: false, key: "F12".into() };
        assert!(validate(&ok).is_ok());
        assert!(validate(&CaptureShortcut { key: "F13".into(), ..ok.clone() }).is_err());
        assert!(validate(&CaptureShortcut { key: "F0".into(), ..ok.clone() }).is_err());
        assert!(validate(&CaptureShortcut { key: "Space".into(), ..ok.clone() }).is_ok());
        assert!(validate(&CaptureShortcut { key: "n".into(), ..ok.clone() }).is_err());
        assert!(validate(&CaptureShortcut { command: false, ..ok }).is_err());
    }

    #[test]
    fn canonical_ignores_order_and_aliases() {
        assert_eq!(canonical("Shift+CmdOrCtrl+Z"), canonical(&format!("{}+Shift+Z", if cfg!(target_os = "macos") { "Command" } else { "Control" })));
        assert!(conflicts_with_menu("CmdOrCtrl+N"));
        assert!(!conflicts_with_menu("Control+Alt+Shift+J"));
    }
}
