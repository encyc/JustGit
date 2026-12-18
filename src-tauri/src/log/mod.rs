use crate::i18n::{deserialize_message_required, Message};
use serde::{Deserialize, Serialize};
use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommandLogEntry {
    pub id: String,
    pub timestamp: String,
    pub repo_path: String,
    pub op_kind: String,
    #[serde(alias = "summaryZh", deserialize_with = "deserialize_message_required")]
    pub summary: Message,
    pub command: String,
    pub args: Vec<String>,
    pub exit_code: i32,
    pub duration_ms: u64,
}

#[derive(Debug)]
pub struct CliLogStore {
    file_path: PathBuf,
    mu: Mutex<()>,
}

impl CliLogStore {
    pub fn new(file_path: PathBuf) -> Self {
        Self {
            file_path,
            mu: Mutex::new(()),
        }
    }

    pub fn append(&self, entry: CommandLogEntry) -> Result<(), std::io::Error> {
        let _guard = self.mu.lock().expect("log store lock poisoned");
        if let Some(parent) = self.file_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.file_path)?;
        let line = serde_json::to_string(&entry).map_err(std::io::Error::other)?;
        writeln!(file, "{}", line)?;
        Ok(())
    }

    pub fn query(
        &self,
        repo_path: Option<&str>,
        search: Option<&str>,
        limit: usize,
    ) -> Result<Vec<CommandLogEntry>, std::io::Error> {
        let _guard = self.mu.lock().expect("log store lock poisoned");
        if !self.file_path.exists() {
            return Ok(Vec::new());
        }
        let file = std::fs::File::open(&self.file_path)?;
        let reader = BufReader::new(file);
        let mut entries = Vec::new();
        for line in reader.lines() {
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            if let Ok(entry) = serde_json::from_str::<CommandLogEntry>(&line) {
                entries.push(entry);
            }
        }
        entries.reverse();

        let search_lc = search
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let filtered = entries
            .into_iter()
            // "-" marks app-level commands (e.g. gh auth) with no repo; show them in every repo view.
            .filter(|e| repo_path.is_none_or(|rp| e.repo_path == rp || e.repo_path == "-"))
            .filter(|e| {
                search_lc.as_ref().is_none_or(|q| {
                    e.command.to_lowercase().contains(q)
                        || e.summary.code.to_lowercase().contains(q)
                        || e.summary
                            .params
                            .values()
                            .any(|v| v.to_lowercase().contains(q))
                        || e.op_kind.to_lowercase().contains(q)
                })
            })
            .take(limit)
            .collect();
        Ok(filtered)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn query_includes_repo_agnostic_entries_marked_with_dash() {
        let tmp = TempDir::new().unwrap();
        let store = CliLogStore::new(tmp.path().join("cli_logs.jsonl"));
        for (id, repo) in [("1", "/repo/a"), ("2", "-")] {
            store
                .append(CommandLogEntry {
                    id: id.into(),
                    timestamp: "2026-12-15T10:00:00Z".into(),
                    repo_path: repo.into(),
                    op_kind: "gh_auth_login".into(),
                    summary: Message::new("gh.log.authLogin"),
                    command: "gh auth login".into(),
                    args: vec!["auth".into(), "login".into()],
                    exit_code: 0,
                    duration_ms: 5,
                })
                .unwrap();
        }
        let res = store.query(Some("/repo/a"), None, 10).unwrap();
        let ids: Vec<_> = res.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, vec!["2", "1"]);
    }

    #[test]
    fn append_and_query_filters_by_repo_and_keyword_in_reverse_chronological_order() {
        let tmp = TempDir::new().unwrap();
        let store = CliLogStore::new(tmp.path().join("cli_logs.jsonl"));
        store
            .append(CommandLogEntry {
                id: "1".into(),
                timestamp: "2026-12-15T10:00:00Z".into(),
                repo_path: "/repo/a".into(),
                op_kind: "merge".into(),
                summary: Message::new("exec.log.merge"),
                command: "git merge --ff-only feat/1".into(),
                args: vec!["merge".into(), "--ff-only".into(), "feat/1".into()],
                exit_code: 0,
                duration_ms: 12,
            })
            .unwrap();
        store
            .append(CommandLogEntry {
                id: "2".into(),
                timestamp: "2026-12-15T10:01:00Z".into(),
                repo_path: "/repo/b".into(),
                op_kind: "merge".into(),
                summary: Message::new("exec.log.merge"),
                command: "git merge --no-ff feat/2".into(),
                args: vec!["merge".into(), "--no-ff".into(), "feat/2".into()],
                exit_code: 0,
                duration_ms: 15,
            })
            .unwrap();
        store
            .append(CommandLogEntry {
                id: "3".into(),
                timestamp: "2026-12-15T10:02:00Z".into(),
                repo_path: "/repo/a".into(),
                op_kind: "merge".into(),
                summary: Message::new("exec.log.merge"),
                command: "git merge --no-ff feat/3".into(),
                args: vec!["merge".into(), "--no-ff".into(), "feat/3".into()],
                exit_code: 0,
                duration_ms: 18,
            })
            .unwrap();

        let res = store.query(Some("/repo/a"), Some("--no-ff"), 10).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, "3");

        let all_a = store.query(Some("/repo/a"), None, 10).unwrap();
        assert_eq!(all_a.len(), 2);
        assert_eq!(all_a[0].id, "3");
        assert_eq!(all_a[1].id, "1");
    }

    #[test]
    fn reads_legacy_log_lines_with_summary_zh_string() {
        let tmp = TempDir::new().unwrap();
        let file = tmp.path().join("cli_logs.jsonl");
        std::fs::write(
            &file,
            r#"{"id":"old","timestamp":"2026-12-15T09:00:00Z","repoPath":"/repo","opKind":"commit","summaryZh":"提交","command":"git commit -m x","args":["commit"],"exitCode":0,"durationMs":5}"#,
        )
        .unwrap();
        let store = CliLogStore::new(file);
        let entries = store.query(Some("/repo"), Some("提交"), 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].summary.params["text"], "提交");
    }
}
