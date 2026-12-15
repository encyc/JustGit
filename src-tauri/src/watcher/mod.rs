use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

pub struct RepoWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl RepoWatcher {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
        }
    }

    pub fn watch(&self, repo_path: PathBuf, app_handle: tauri::AppHandle) {
        let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(1)));
        let repo_str = repo_path.to_string_lossy().to_string();

        let watcher = RecommendedWatcher::new(
            move |res: Result<notify::Event, notify::Error>| {
                if let Ok(event) = res {
                    // Ignore noisy .git/objects or index.lock transient events
                    let relevant = event.paths.iter().any(|p| {
                        let s = p.to_string_lossy();
                        !s.contains(".git/objects") && !s.ends_with("index.lock")
                    });
                    if !relevant {
                        return;
                    }
                    let mut last = last_emit.lock().unwrap();
                    if last.elapsed() >= Duration::from_millis(150) {
                        *last = Instant::now();
                        let _ = app_handle.emit("repo-changed", repo_str.clone());
                    }
                }
            },
            Config::default(),
        );

        if let Ok(mut w) = watcher {
            let _ = w.watch(&repo_path, RecursiveMode::Recursive);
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
