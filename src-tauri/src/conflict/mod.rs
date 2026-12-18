use crate::git::{GitAdapter, GitError};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileSummary {
    pub path: String,
    pub index_status: char,
    pub worktree_status: char,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictStages {
    pub path: String,
    pub base: Option<String>,
    pub current: Option<String>,
    pub incoming: Option<String>,
    pub working: Option<String>,
    pub is_delete_conflict: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "content", rename_all = "camelCase")]
pub enum ConflictResolution {
    KeepContent(String),
    DeleteFile,
}

pub struct ConflictManager {
    adapter: GitAdapter,
}

impl ConflictManager {
    pub fn new(adapter: GitAdapter) -> Self {
        Self { adapter }
    }

    pub fn list_conflicts(
        &self,
        worktree_path: &Path,
    ) -> Result<Vec<ConflictFileSummary>, GitError> {
        let status = self.adapter.status(worktree_path)?;
        Ok(status
            .files
            .into_iter()
            .filter(|f| f.unmerged)
            .map(|f| ConflictFileSummary {
                path: f.path,
                index_status: f.index_status,
                worktree_status: f.worktree_status,
            })
            .collect())
    }

    pub fn get_stages(
        &self,
        worktree_path: &Path,
        file_path: &str,
    ) -> Result<ConflictStages, GitError> {
        let base = self.read_stage(worktree_path, 1, file_path)?;
        let current = self.read_stage(worktree_path, 2, file_path)?;
        let incoming = self.read_stage(worktree_path, 3, file_path)?;

        let working = crate::git::paths::read_worktree_entry_no_follow(worktree_path, file_path)?;

        let is_delete_conflict = current.is_none() || incoming.is_none();

        Ok(ConflictStages {
            path: file_path.to_string(),
            base,
            current,
            incoming,
            working,
            is_delete_conflict,
        })
    }

    pub fn resolve_file(
        &self,
        worktree_path: &Path,
        file_path: &str,
        resolution: ConflictResolution,
    ) -> Result<(), GitError> {
        match resolution {
            ConflictResolution::KeepContent(content) => {
                crate::git::paths::write_worktree_entry_no_follow(
                    worktree_path,
                    file_path,
                    &content,
                )?;
                self.adapter
                    .run(worktree_path, &["add", "--", file_path], &[])?;
            }
            ConflictResolution::DeleteFile => {
                self.adapter
                    .run(worktree_path, &["rm", "-f", "--", file_path], &[])?;
            }
        }
        Ok(())
    }

    pub fn verify_all_resolved(&self, worktree_path: &Path) -> Result<Vec<String>, GitError> {
        let remaining = self
            .list_conflicts(worktree_path)?
            .into_iter()
            .map(|c| c.path)
            .collect();
        Ok(remaining)
    }

    fn read_stage(
        &self,
        worktree_path: &Path,
        stage: u8,
        file_path: &str,
    ) -> Result<Option<String>, GitError> {
        let spec = format!(":{}:{}", stage, file_path);
        let out = self
            .adapter
            .run_allow_exit(worktree_path, &["show", &spec], &[])?;
        if out.code == 0 {
            Ok(Some(out.stdout))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::GitAdapter;
    use tempfile::TempDir;

    #[cfg(unix)]
    #[test]
    fn get_stages_and_resolve_never_follow_a_worktree_symlink() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        let outside = tmp.path().join("outside.txt");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&outside, "outside secret\n").unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(&dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(&dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        symlink(&outside, dir.join("leak")).unwrap();

        let cm = ConflictManager::new(adapter.clone());
        let stages = cm.get_stages(&dir, "leak").unwrap();
        let expected_link = outside.to_string_lossy().to_string();
        assert_eq!(stages.working.as_deref(), Some(expected_link.as_str()));
        assert!(!stages
            .working
            .as_deref()
            .unwrap()
            .contains("outside secret"));

        cm.resolve_file(
            &dir,
            "leak",
            ConflictResolution::KeepContent("resolved\n".into()),
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(&outside).unwrap(),
            "outside secret\n"
        );
        assert!(!std::fs::symlink_metadata(dir.join("leak"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(
            std::fs::read_to_string(dir.join("leak")).unwrap(),
            "resolved\n"
        );
        assert_eq!(
            adapter.run(&dir, &["show", ":leak"], &[]).unwrap().stdout,
            "resolved\n"
        );
    }

    #[test]
    fn get_stages_returns_base_current_incoming_for_content_conflict_and_resolves() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("app.ts"), "base\n").unwrap();
        adapter.run(dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "base"], &[]).unwrap();

        adapter.run(dir, &["switch", "-c", "feat/a"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "incoming\n").unwrap();
        adapter.run(dir, &["add", "app.ts"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "incoming"], &[])
            .unwrap();

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("app.ts"), "current\n").unwrap();
        adapter.run(dir, &["add", "app.ts"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "current"], &[]).unwrap();

        let merge_res = adapter
            .run_allow_exit(dir, &["merge", "feat/a"], &[])
            .unwrap();
        assert_ne!(merge_res.code, 0);

        let cm = ConflictManager::new(adapter);
        let list = cm.list_conflicts(dir).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].path, "app.ts");

        let stages = cm.get_stages(dir, "app.ts").unwrap();
        assert_eq!(stages.base.as_deref(), Some("base\n"));
        assert_eq!(stages.current.as_deref(), Some("current\n"));
        assert_eq!(stages.incoming.as_deref(), Some("incoming\n"));
        assert!(!stages.is_delete_conflict);

        cm.resolve_file(
            dir,
            "app.ts",
            ConflictResolution::KeepContent("resolved\n".into()),
        )
        .unwrap();
        assert!(cm.verify_all_resolved(dir).unwrap().is_empty());
    }

    #[test]
    fn get_stages_handles_modify_delete_conflict_without_crashing_and_supports_delete_resolution() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("legacy.ts"), "v1\n").unwrap();
        adapter.run(dir, &["add", "legacy.ts"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "base"], &[]).unwrap();

        adapter
            .run(dir, &["switch", "-c", "feat/del"], &[])
            .unwrap();
        adapter.run(dir, &["rm", "legacy.ts"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "delete legacy"], &[])
            .unwrap();

        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("legacy.ts"), "v2\n").unwrap();
        adapter.run(dir, &["add", "legacy.ts"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "modify legacy"], &[])
            .unwrap();

        let merge_res = adapter
            .run_allow_exit(dir, &["merge", "feat/del"], &[])
            .unwrap();
        assert_ne!(merge_res.code, 0);

        let cm = ConflictManager::new(adapter);
        let stages = cm.get_stages(dir, "legacy.ts").unwrap();
        assert!(stages.base.is_some());
        assert!(stages.current.is_some());
        assert!(stages.incoming.is_none());
        assert!(stages.is_delete_conflict);

        cm.resolve_file(dir, "legacy.ts", ConflictResolution::DeleteFile)
            .unwrap();
        assert!(cm.verify_all_resolved(dir).unwrap().is_empty());
    }
}
