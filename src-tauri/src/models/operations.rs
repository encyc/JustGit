use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitOperation {
    pub id: String,
    pub worktree_path: PathBuf,
    pub kind: OperationKind,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum OperationKind {
    Commit {
        files: Vec<String>,
        message: String,
    },
    BranchCreate {
        name: String,
        start_point: String,
    },
    BranchSwitch {
        branch: String,
    },
    BranchDelete {
        branch: String,
        force: bool,
    },
    Merge {
        source_branch: String,
        target_branch: String,
        strategy: MergeStrategy,
        squash_message: Option<String>,
    },
    WorktreeAdd {
        path: PathBuf,
        branch: String,
        create_branch: bool,
        start_point: Option<String>,
    },
    WorktreeRemove {
        path: PathBuf,
        force: bool,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MergeStrategy {
    FfOnly,
    NoFf,
    Squash,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reversibility {
    Safe,
    RecoverableViaReflog,
    Destructive,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FlagExplanation {
    pub flag: String,
    pub meaning_zh: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CliCommandSpec {
    pub program: String,
    pub args: Vec<String>,
    pub display: String,
    pub summary_zh: String,
    pub flags: Vec<FlagExplanation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OperationExplanation {
    pub title_zh: String,
    pub consequence_zh: String,
    pub reversibility: Reversibility,
    pub commands: Vec<CliCommandSpec>,
}
