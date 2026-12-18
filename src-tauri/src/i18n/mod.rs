use crate::exec::ExecError;
use crate::git::GitError;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

/// Language-neutral structured message returned by the backend.
/// Frontend dictionaries own all Chinese / English copy.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub code: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, String>,
}

impl Message {
    pub fn new(code: &str) -> Self {
        Self {
            code: code.to_string(),
            params: BTreeMap::new(),
        }
    }

    pub fn param(mut self, key: &str, value: impl ToString) -> Self {
        self.params.insert(key.to_string(), value.to_string());
        self
    }

    pub fn from_legacy(value: String) -> Self {
        Self::new("legacy").param("text", value)
    }
}

pub fn msg(code: &str) -> Message {
    Message::new(code)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl ApiError {
    pub fn new(code: &str) -> Self {
        Self {
            code: code.to_string(),
            params: BTreeMap::new(),
            detail: None,
        }
    }

    pub fn param(mut self, key: &str, value: impl ToString) -> Self {
        self.params.insert(key.to_string(), value.to_string());
        self
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub fn into_message(self) -> (Message, Option<String>) {
        (
            Message {
                code: self.code,
                params: self.params,
            },
            self.detail,
        )
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}]", self.code)?;
        if !self.params.is_empty() {
            write!(f, " {:?}", self.params)?;
        }
        if let Some(detail) = &self.detail {
            write!(f, ": {}", detail)?;
        }
        Ok(())
    }
}

impl std::error::Error for ApiError {}

impl From<GitError> for ApiError {
    fn from(err: GitError) -> Self {
        match err {
            GitError::SpawnFailed(e) => {
                ApiError::new("git_spawn_failed").with_detail(e.to_string())
            }
            GitError::CommandFailed {
                code,
                stderr,
                stdout,
            } => {
                let detail = if !stderr.trim().is_empty() {
                    stderr.trim().to_string()
                } else {
                    stdout.trim().to_string()
                };
                let api_err = ApiError::new("git_command_failed").param("code", code);
                if detail.is_empty() {
                    api_err
                } else {
                    api_err.with_detail(detail)
                }
            }
            GitError::UnsupportedVersion { found } => {
                ApiError::new("git_version_too_low").param("found", found)
            }
            GitError::InvalidVersionOutput(raw) => {
                ApiError::new("git_version_parse_failed").with_detail(raw)
            }
            GitError::ParseError(detail) => ApiError::new("git_parse_error").with_detail(detail),
        }
    }
}

impl From<ExecError> for ApiError {
    fn from(err: ExecError) -> Self {
        match err {
            ExecError::FingerprintMismatch => ApiError::new("fingerprint_mismatch"),
            ExecError::PendingRecoverySession => ApiError::new("pending_recovery_session"),
            ExecError::NoActiveSession => ApiError::new("no_active_session"),
            ExecError::InvalidState => ApiError::new("invalid_session_state"),
            ExecError::UnresolvedConflicts(count) => {
                ApiError::new("unresolved_conflicts").param("count", count)
            }
            ExecError::MergeTargetNotCheckedOut(branch) => {
                ApiError::new("merge_target_not_checked_out").param("branch", branch)
            }
            ExecError::CherryPickTargetNotCheckedOut(branch) => {
                ApiError::new("cherry_pick_target_not_checked_out").param("branch", branch)
            }
            ExecError::WorktreeNotClean(path, count) => {
                ApiError::new("worktree_not_clean").param("path", path).param("count", count)
            }
            ExecError::OperationInProgress(path) => {
                ApiError::new("operation_in_progress").param("path", path)
            }
            ExecError::InvalidCommit(hash) => {
                ApiError::new("invalid_commit").param("hash", hash)
            }
            ExecError::InvalidPlan => ApiError::new("invalid_plan"),
            ExecError::Git(e) => ApiError::from(e),
            ExecError::Io(e) => ApiError::new("io_error").with_detail(e.to_string()),
        }
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        ApiError::new("io_error").with_detail(e.to_string())
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawMessage {
    Structured(Message),
    Legacy(String),
}

impl RawMessage {
    fn into_message(self) -> Message {
        match self {
            RawMessage::Structured(message) => message,
            RawMessage::Legacy(value) => Message::from_legacy(value),
        }
    }
}

/// Deserialize a required structured message, tolerating legacy Chinese-only strings.
pub fn deserialize_message_required<'de, D>(deserializer: D) -> Result<Message, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = RawMessage::deserialize(deserializer)?;
    Ok(raw.into_message())
}

/// Deserialize an optional structured message, tolerating legacy strings or null.
pub fn deserialize_message_option<'de, D>(deserializer: D) -> Result<Option<Message>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = Option::<RawMessage>::deserialize(deserializer)?;
    Ok(raw.map(RawMessage::into_message))
}

/// Deserialize a vector of structured messages, tolerating legacy Chinese-only strings.
pub fn deserialize_message_vec<'de, D>(deserializer: D) -> Result<Vec<Message>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = Vec::<RawMessage>::deserialize(deserializer)?;
    Ok(raw.into_iter().map(RawMessage::into_message).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_serializes_code_and_optional_params() {
        let message = msg("sim.commit.created").param("count", 2);
        let json = serde_json::to_value(&message).unwrap();
        assert_eq!(json["code"], "sim.commit.created");
        assert_eq!(json["params"]["count"], "2");

        let bare = msg("sim.worktree.missing");
        let json = serde_json::to_value(&bare).unwrap();
        assert_eq!(json["code"], "sim.worktree.missing");
        assert!(json.get("params").is_none());
    }

    #[test]
    fn api_error_serializes_code_params_and_optional_detail() {
        let err = ApiError::new("fingerprint_mismatch");
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["code"], "fingerprint_mismatch");
        assert!(json.get("detail").is_none());

        let with_detail = ApiError::new("io_error").with_detail("disk full");
        let json = serde_json::to_value(with_detail).unwrap();
        assert_eq!(json["detail"], "disk full");
    }

    #[derive(Deserialize)]
    struct LegacyHolder {
        #[serde(deserialize_with = "deserialize_message_required")]
        summary: Message,
        #[serde(default, deserialize_with = "deserialize_message_option")]
        error_message: Option<Message>,
        #[serde(default, deserialize_with = "deserialize_message_vec")]
        warnings: Vec<Message>,
    }

    #[test]
    fn legacy_strings_are_wrapped_as_legacy_messages() {
        let holder: LegacyHolder = serde_json::from_str(
            r#"{"summary":"合并","error_message":"坏了","warnings":["注意"]}"#,
        )
        .unwrap();
        assert_eq!(holder.summary.code, "legacy");
        assert_eq!(holder.summary.params["text"], "合并");
        assert_eq!(holder.error_message.unwrap().params["text"], "坏了");
        assert_eq!(holder.warnings[0].params["text"], "注意");
    }

    #[test]
    fn git_error_maps_to_stable_codes_and_params() {
        let err = ApiError::from(GitError::UnsupportedVersion {
            found: "2.20.0".into(),
        });
        assert_eq!(err.code, "git_version_too_low");
        assert_eq!(err.params["found"], "2.20.0");
    }
}
