use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

const DEBOUNCE: Duration = Duration::from_millis(150);

#[derive(Debug, Default)]
struct DebounceState {
    pending: BTreeSet<String>,
    deadline: Option<Instant>,
}

impl DebounceState {
    fn push(&mut self, paths: impl IntoIterator<Item = String>, now: Instant, delay: Duration) {
        self.pending.extend(paths);
        self.deadline = Some(now + delay);
    }

    fn take_due(&mut self, now: Instant) -> Option<Vec<String>> {
        if !self.deadline.is_some_and(|deadline| now >= deadline) {
            return None;
        }
        self.deadline = None;
        let paths = std::mem::take(&mut self.pending);
        Some(paths.into_iter().collect())
    }
}

pub struct RepoWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
    stop: Mutex<Option<Arc<AtomicBool>>>,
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
    if comps
        .iter()
        .any(|c| c == "node_modules" || c == "target" || c == "index.lock")
    {
        return true;
    }
    comps
        .windows(2)
        .any(|w| w[0] == ".git" && w[1] == "objects")
}

impl RepoWatcher {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            stop: Mutex::new(None),
        }
    }

    pub fn watch(&self, watch_roots: Vec<PathBuf>, repo_id: String, app_handle: tauri::AppHandle) {
        let (tx, rx) = mpsc::channel::<Vec<String>>();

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
                    // Every event extends the trailing deadline. The worker
                    // below emits the coalesced paths after the quiet period,
                    // so a final write inside a burst is never dropped.
                    let _ = tx.send(paths);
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
            let stop = Arc::new(AtomicBool::new(false));
            let watch_stop = stop.clone();
            let emit_handle = app_handle;
            let emit_repo = repo_id;
            std::thread::spawn(move || {
                let mut debounce = DebounceState::default();
                loop {
                    if watch_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    if debounce.deadline.is_some() {
                        let now = Instant::now();
                        if let Some(paths) = debounce.take_due(now) {
                            if watch_stop.load(Ordering::Relaxed) {
                                break;
                            }
                            let _ = emit_handle.emit(
                                "repo-changed",
                                RepoChangedEvent {
                                    repo_id: emit_repo.clone(),
                                    paths,
                                },
                            );
                            continue;
                        }
                        let wait = debounce
                            .deadline
                            .map(|deadline| deadline.saturating_duration_since(now))
                            .unwrap_or(DEBOUNCE);
                        match rx.recv_timeout(wait) {
                            Ok(paths) => debounce.push(paths, Instant::now(), DEBOUNCE),
                            Err(RecvTimeoutError::Timeout) => {}
                            Err(RecvTimeoutError::Disconnected) => break,
                        }
                    } else {
                        match rx.recv() {
                            Ok(paths) => debounce.push(paths, Instant::now(), DEBOUNCE),
                            Err(_) => break,
                        }
                    }
                }
            });
            if let Some(old) = self.stop.lock().unwrap().replace(stop) {
                old.store(true, Ordering::Relaxed);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trailing_debounce_coalesces_paths_after_the_quiet_period() {
        let start = Instant::now();
        let mut debounce = DebounceState::default();
        debounce.push(vec!["a.ts".to_string()], start, Duration::from_millis(150));
        assert!(debounce
            .take_due(start + Duration::from_millis(100))
            .is_none());
        debounce.push(
            vec!["b.ts".to_string(), "a.ts".to_string()],
            start + Duration::from_millis(100),
            Duration::from_millis(150),
        );
        assert!(debounce
            .take_due(start + Duration::from_millis(200))
            .is_none());
        assert_eq!(
            debounce.take_due(start + Duration::from_millis(250)),
            Some(vec!["a.ts".to_string(), "b.ts".to_string()])
        );
        assert!(debounce
            .take_due(start + Duration::from_millis(300))
            .is_none());
    }
}
