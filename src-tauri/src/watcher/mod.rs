use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

pub struct RepoWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

/// Emitted on `repo-changed`. Carries the paths that triggered the event so
/// the frontend can tell a worktree-file edit from a `.git` ref change.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoChangedEvent {
    pub repo_id: String,
    pub paths: Vec<String>,
}

fn is_ignored_path(path: &Path) -> bool {
    let comps: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_string()),
            _ => None,
        })
        .collect();
    if comps.iter().any(|c| c == "node_modules" || c == "target" || c == "index.lock") {
        return true;
    }
    comps.windows(2).any(|w| w[0] == ".git" && w[1] == "objects")
}

impl RepoWatcher {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
        }
    }

    pub fn watch(&self, watch_roots: Vec<PathBuf>, repo_id: String, app_handle: tauri::AppHandle) {
        let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(1)));

        let watcher = RecommendedWatcher::new(
            move |res: Result<notify::Event, notify::Error>| {
                if let Ok(event) = res {
                    let paths: Vec<String> = event
                        .paths
                        .iter()
                        .filter(|p| !is_ignored_path(p))
                        .map(|p| p.to_string_lossy().to_string())
                        .collect();
                    if paths.is_empty() {
                        return;
                    }
                    let mut last = last_emit.lock().unwrap();
                    if last.elapsed() >= Duration::from_millis(150) {
                        *last = Instant::now();
                        let _ = app_handle.emit(
                            "repo-changed",
                            RepoChangedEvent {
                                repo_id: repo_id.clone(),
                                paths,
                            },
                        );
                    }
                }
            },
            Config::default(),
        );

        if let Ok(mut w) = watcher {
            for root in watch_roots {
                if root.exists() {
                    let _ = w.watch(&root, RecursiveMode::Recursive);
                }
            }
            let mut guard = self.watcher.lock().unwrap();
            *guard = Some(w);
        }
    }
}

impl Default for RepoWatcher {
    fn default() -> Self {
        Self::new()
    }
}
