use crate::i18n::{deserialize_message_option, deserialize_message_vec, Message};
use crate::models::{GitOperation, MergeStrategy};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExecutionState {
    Idle,
    Executing,
    ConflictPaused,
    Completed,
    Aborted,
    Failed,
    Recovery,
}

/// What kind of compensation a recorded step needs. The rollback switch is
/// exhaustive over this enum, so a new operation can't silently skip undo.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UndoKind {
    Commit,
    BranchCreate,
    BranchSwitch,
    Merge,
    WorktreeAdd,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepUndoRecord {
    pub op_id: String,
    pub worktree_path: PathBuf,
    #[serde(alias = "stepType")]
    pub kind: UndoKind,
    pub pre_head: Option<String>,
    pub target_branch: Option<String>,
    pub previous_branch: Option<String>,
    pub created_branch: Option<String>,
    pub created_worktree: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionJournal {
    pub session_id: String,
    pub common_dir: PathBuf,
    pub state: ExecutionState,
    pub operations: Vec<GitOperation>,
    pub current_index: usize,
    pub active_worktree: Option<PathBuf>,
    pub active_pre_head: Option<String>,
    pub active_target_branch: Option<String>,
    pub active_squash_message: Option<String>,
    pub active_merge_strategy: Option<MergeStrategy>,
    pub undo_records: Vec<StepUndoRecord>,
    #[serde(default, deserialize_with = "deserialize_message_option")]
    pub error_message: Option<Message>,
    #[serde(default)]
    pub error_detail: Option<String>,
    #[serde(default, deserialize_with = "deserialize_message_vec")]
    pub warnings: Vec<Message>,
}

impl ExecutionJournal {
    pub fn file_path(journal_dir: &Path, common_dir: &Path) -> PathBuf {
        let mut hasher = DefaultHasher::new();
        common_dir.to_string_lossy().hash(&mut hasher);
        journal_dir.join(format!("journal-{:016x}.json", hasher.finish()))
    }

    pub fn save(&self, journal_dir: &Path) -> Result<(), std::io::Error> {
        std::fs::create_dir_all(journal_dir)?;
        let path = Self::file_path(journal_dir, &self.common_dir);
        let json = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        std::fs::write(path, json)
    }

    pub fn load(journal_dir: &Path, common_dir: &Path) -> Result<Option<Self>, std::io::Error> {
        let path = Self::file_path(journal_dir, common_dir);
        if !path.exists() {
            return Ok(None);
        }
        let raw = std::fs::read_to_string(path)?;
        let journal = serde_json::from_str(&raw).map_err(std::io::Error::other)?;
        Ok(Some(journal))
    }

    pub fn clear(journal_dir: &Path, common_dir: &Path) -> Result<(), std::io::Error> {
        let path = Self::file_path(journal_dir, common_dir);
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }
}
