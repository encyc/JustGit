use crate::i18n::ApiError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

pub const DEFAULT_WORKTREE_ROOT: &str = ".worktrees";

fn default_version() -> u32 {
    1
}

fn default_theme() -> String {
    "system".to_string()
}

fn default_locale() -> String {
    "zh-CN".to_string()
}

fn default_worktree_root() -> String {
    DEFAULT_WORKTREE_ROOT.to_string()
}

fn default_diff_view_mode() -> String {
    "inline".to_string()
}

fn default_diff_scope() -> String {
    "diff".to_string()
}

fn default_true() -> bool {
    true
}

fn default_log_limit() -> u32 {
    100
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_locale")]
    pub locale: String,
    #[serde(default = "default_diff_view_mode")]
    pub diff_view_mode: String,
    #[serde(default = "default_diff_scope")]
    pub diff_scope: String,
    #[serde(default)]
    pub fetch_prune: bool,
    #[serde(default = "default_true")]
    pub push_set_upstream: bool,
    #[serde(default = "default_true")]
    pub stash_include_untracked: bool,
    #[serde(default = "default_log_limit")]
    pub cli_log_limit: u32,
    #[serde(default)]
    pub open_log_on_apply: bool,
    /// "merge" | "ffOnly" | "rebase" — the default pull integration.
    #[serde(default)]
    pub pull_mode: String,
}

impl Default for GlobalSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            locale: default_locale(),
            diff_view_mode: default_diff_view_mode(),
            diff_scope: default_diff_scope(),
            fetch_prune: false,
            push_set_upstream: default_true(),
            stash_include_untracked: default_true(),
            cli_log_limit: default_log_limit(),
            open_log_on_apply: false,
            pull_mode: "merge".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSettings {
    #[serde(default = "default_worktree_root")]
    pub worktree_root: String,
}

impl Default for ProjectSettings {
    fn default() -> Self {
        Self {
            worktree_root: default_worktree_root(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub global: GlobalSettings,
    #[serde(default)]
    pub projects: BTreeMap<String, ProjectSettings>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: default_version(),
            global: GlobalSettings::default(),
            projects: BTreeMap::new(),
        }
    }
}

impl Settings {
    pub fn project(&self, key: &str) -> ProjectSettings {
        self.projects.get(key).cloned().unwrap_or_default()
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn default_settings_path() -> PathBuf {
    home_dir().join(".justgit").join("settings.json")
}

/// Normalize and validate a repository-relative worktree root.
pub fn normalize_worktree_root(raw: &str) -> Result<String, ApiError> {
    let unified = raw.trim().replace('\\', "/");
    if unified.is_empty() {
        return Err(ApiError::new("settings_root_empty"));
    }
    let path = Path::new(&unified);
    if path.is_absolute() {
        return Err(ApiError::new("settings_root_absolute"));
    }
    if path.components().any(|c| {
        matches!(
            c,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(ApiError::new("settings_root_parent"));
    }
    let cleaned: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_string()),
            _ => None,
        })
        .filter(|s| !s.is_empty() && s != ".")
        .collect();
    if cleaned.is_empty() {
        return Err(ApiError::new("settings_root_invalid"));
    }
    Ok(cleaned.join("/"))
}

pub fn validate_settings(settings: &mut Settings) -> Result<(), ApiError> {
    if !matches!(settings.global.theme.as_str(), "system" | "light" | "dark") {
        return Err(ApiError::new("settings_theme_invalid"));
    }
    if !matches!(settings.global.locale.as_str(), "zh-CN" | "en-US") {
        return Err(ApiError::new("settings_locale_invalid"));
    }
    if !matches!(settings.global.diff_view_mode.as_str(), "inline" | "split") {
        return Err(ApiError::new("settings_diff_view_invalid"));
    }
    if !matches!(settings.global.diff_scope.as_str(), "diff" | "full") {
        return Err(ApiError::new("settings_diff_scope_invalid"));
    }
    if !(10..=1000).contains(&settings.global.cli_log_limit) {
        return Err(ApiError::new("settings_log_limit_invalid"));
    }
    settings.version = 1;
    for project in settings.projects.values_mut() {
        project.worktree_root = normalize_worktree_root(&project.worktree_root)?;
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn default_store() -> Self {
        Self::new(default_settings_path())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> Settings {
        let raw = match std::fs::read_to_string(&self.path) {
            Ok(raw) => raw,
            Err(_) => return Settings::default(),
        };
        let mut settings: Settings = match serde_json::from_str(&raw) {
            Ok(settings) => settings,
            Err(_) => return Settings::default(),
        };
        if validate_settings(&mut settings).is_err() {
            return Settings::default();
        }
        settings
    }

    pub fn save(&self, settings: &Settings) -> Result<(), ApiError> {
        let mut normalized = settings.clone();
        validate_settings(&mut normalized)?;
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(&normalized)
            .map_err(|e| ApiError::new("settings_serialize_failed").with_detail(e.to_string()))?;
        let tmp_path = self.path.with_file_name(format!(
            "{}.tmp",
            self.path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "settings.json".to_string())
        ));
        std::fs::write(&tmp_path, json)?;
        if std::fs::rename(&tmp_path, &self.path).is_err() {
            let _ = std::fs::remove_file(&self.path);
            std::fs::rename(&tmp_path, &self.path)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn missing_file_returns_defaults() {
        let tmp = TempDir::new().unwrap();
        let store = SettingsStore::new(tmp.path().join("settings.json"));
        let settings = store.load();
        assert_eq!(settings.global.theme, "system");
        assert_eq!(settings.global.locale, "zh-CN");
        assert_eq!(
            settings.project("/repo/.git").worktree_root,
            DEFAULT_WORKTREE_ROOT
        );
    }

    #[test]
    fn corrupt_file_returns_defaults() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("settings.json");
        std::fs::write(&path, "{not valid json").unwrap();
        let store = SettingsStore::new(path);
        assert_eq!(store.load().global.locale, "zh-CN");
    }

    #[test]
    fn save_and_load_roundtrip_creates_parent_dirs() {
        let tmp = TempDir::new().unwrap();
        let store = SettingsStore::new(tmp.path().join(".justgit").join("settings.json"));
        let mut settings = Settings::default();
        settings.global.theme = "light".into();
        settings.global.locale = "en-US".into();
        settings.projects.insert(
            "/repo/.git".into(),
            ProjectSettings {
                worktree_root: ".agents/worktree/".into(),
            },
        );
        store.save(&settings).unwrap();
        let loaded = store.load();
        assert_eq!(loaded.global.theme, "light");
        assert_eq!(loaded.global.locale, "en-US");
        assert_eq!(
            loaded.project("/repo/.git").worktree_root,
            ".agents/worktree"
        );
    }

    #[test]
    fn rejects_absolute_or_parent_worktree_root() {
        assert!(normalize_worktree_root("/abs/path").is_err());
        assert!(normalize_worktree_root("../escape").is_err());
        assert!(normalize_worktree_root("  ").is_err());
        assert_eq!(
            normalize_worktree_root(".worktrees/").unwrap(),
            ".worktrees"
        );
    }

    #[test]
    fn save_rejects_invalid_theme() {
        let tmp = TempDir::new().unwrap();
        let store = SettingsStore::new(tmp.path().join("settings.json"));
        let mut settings = Settings::default();
        settings.global.theme = "neon".into();
        let err = store.save(&settings).unwrap_err();
        assert_eq!(err.code, "settings_theme_invalid");
    }

    #[test]
    fn default_path_is_under_home_dot_justgit() {
        let path = default_settings_path();
        assert!(path.ends_with(".justgit/settings.json"));
    }
    #[test]
    fn legacy_settings_file_gets_defaults_for_new_global_fields() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("settings.json");
        std::fs::write(
            &path,
            r#"{"version":1,"global":{"theme":"dark","locale":"en-US"},"projects":{}}"#,
        )
        .unwrap();
        let loaded = SettingsStore::new(path).load();
        assert_eq!(loaded.global.theme, "dark");
        assert_eq!(loaded.global.locale, "en-US");
        assert_eq!(loaded.global.diff_view_mode, "inline");
        assert_eq!(loaded.global.diff_scope, "diff");
        assert!(!loaded.global.fetch_prune);
        assert!(loaded.global.push_set_upstream);
        assert!(loaded.global.stash_include_untracked);
        assert_eq!(loaded.global.cli_log_limit, 100);
        assert!(!loaded.global.open_log_on_apply);
    }

    #[test]
    fn validate_rejects_unknown_diff_view_scope_and_log_limit() {
        let mut s = Settings::default();
        s.global.diff_view_mode = "wat".into();
        assert_eq!(
            validate_settings(&mut s).unwrap_err().code,
            "settings_diff_view_invalid"
        );
        let mut s = Settings::default();
        s.global.diff_scope = "side".into();
        assert_eq!(
            validate_settings(&mut s).unwrap_err().code,
            "settings_diff_scope_invalid"
        );
        let mut s = Settings::default();
        s.global.cli_log_limit = 5;
        assert_eq!(
            validate_settings(&mut s).unwrap_err().code,
            "settings_log_limit_invalid"
        );
    }

    #[test]
    fn invalid_new_field_in_file_falls_back_to_defaults() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("settings.json");
        std::fs::write(
            &path,
            r#"{"version":1,"global":{"theme":"dark","locale":"en-US","diffViewMode":"wat"},"projects":{}}"#,
        )
        .unwrap();
        let loaded = SettingsStore::new(path).load();
        assert_eq!(loaded.global.theme, "system");
        assert_eq!(loaded.global.diff_view_mode, "inline");
    }
}
