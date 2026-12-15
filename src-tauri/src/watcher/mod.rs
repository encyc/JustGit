use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

pub struct RepoWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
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
                    let relevant = event.paths.iter().any(|p| !is_ignored_path(p));
                    if !relevant {
                        return;
                    }
                    let mut last = last_emit.lock().unwrap();
                    if last.elapsed() >= Duration::from_millis(150) {
                        *last = Instant::now();
                        let _ = app_handle.emit("repo-changed", repo_id.clone());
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
