use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitError {
    #[error("failed to spawn git: {0}")]
    SpawnFailed(#[from] std::io::Error),
    #[error("git command failed ({code}): {stderr}")]
    CommandFailed {
        code: i32,
        stderr: String,
        stdout: String,
    },
    #[error("Git version {found} is too old; JustGit requires Git >= 2.38.0 for workspace-free merge preflight")]
    UnsupportedVersion { found: String },
    #[error("failed to parse git version output: {0}")]
    InvalidVersionOutput(String),
    #[error("invalid repository path or failed to parse state: {0}")]
    ParseError(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitVersion {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    pub raw: String,
}

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

struct RawGitOutput {
    code: i32,
    stdout: Vec<u8>,
    stderr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileStatusEntry {
    pub path: String,
    pub index_status: char,
    pub worktree_status: char,
    pub untracked: bool,
    pub unmerged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    pub branch: Option<String>,
    pub head_oid: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<FileStatusEntry>,
    pub has_conflicts: bool,
    pub operation_in_progress: OperationInProgress,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OperationInProgress {
    None,
    Merge,
    SquashMerge,
    CherryPick,
    Revert,
    Rebase,
    /// `git am` is running (rebase-apply/applying exists).
    Am,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub head_oid: String,
    pub is_current: bool,
    pub upstream: Option<String>,
    pub checked_out_in: Option<PathBuf>,
    /// Committer date of the tip commit, in unix seconds; 0 when unknown. The
    /// sidebar lists the most recently touched branches first.
    pub committed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: PathBuf,
    pub head_oid: String,
    pub branch: Option<String>,
    pub is_main: bool,
    pub is_bare: bool,
    /// Locked against prune and move (`worktree lock`).
    pub locked: bool,
    pub is_dirty: bool,
    pub dirty_count: usize,
    /// Committer date of the worktree's HEAD commit, in unix seconds; 0 when
    /// unknown. There is no "worktree touched" record in git, so the commit
    /// the worktree sits on stands in for it.
    pub committed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileEntry {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitNode {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub message: String,
    pub author: String,
    pub date: String,
    /// `git log %G?`: signature state of the commit (None when unsigned).
    #[serde(default)]
    pub signature: Option<String>,
    pub refs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    /// 1-based line in the final (worktree or requested ref) version.
    pub line_no: u32,
    pub commit_hash: String,
    /// Line in the commit that introduced it.
    pub orig_line: u32,
    pub author: String,
    /// Author time of the introducing commit, unix seconds.
    pub time: i64,
    pub summary: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    /// Position in the log: `HEAD@{n}` matches the index git prints.
    pub selector: String,
    pub oid: String,
    pub action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareResult {
    /// Commits reachable from `head` but not `base`, newest first.
    pub commits: Vec<CommitNode>,
    /// Files changed between the merge base and `head` (`base...head`).
    pub files: Vec<CommitFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagEntry {
    pub name: String,
    /// The tag object for annotated tags, the commit for lightweight ones.
    pub oid: String,
    pub annotated: bool,
    /// The commit the tag points at (differs from `oid` only when annotated).
    pub target_oid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBranchInfo {
    pub name: String,
    pub remote: String,
    pub branch: String,
    pub head_oid: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePreview {
    pub mime_type: String,
    pub data_url: String,
}

/// How much image data may be embedded in one preview response. Base64 adds
/// roughly a third on top, and the whole payload crosses the IPC boundary.
pub const MAX_IMAGE_PREVIEW_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContentPreview {
    pub exists: bool,
    pub binary: bool,
    pub content: Option<String>,
    /// A data URL for raster formats the webview can display. Images still
    /// count as binary: they have no text content.
    #[serde(default)]
    pub image: Option<ImagePreview>,
    /// The file looks like an image by its magic bytes but exceeds the size
    /// cap, so the UI can say that instead of showing the generic binary copy.
    #[serde(default)]
    pub image_too_large: bool,
}

impl FileContentPreview {
    fn missing() -> Self {
        Self {
            exists: false,
            binary: false,
            content: None,
            image: None,
            image_too_large: false,
        }
    }

    fn binary() -> Self {
        Self {
            exists: true,
            binary: true,
            content: None,
            image: None,
            image_too_large: false,
        }
    }

    fn text(content: String) -> Self {
        Self {
            exists: true,
            binary: false,
            content: Some(content),
            image: None,
            image_too_large: false,
        }
    }

    fn with_image(image: ImagePreview) -> Self {
        Self {
            exists: true,
            binary: true,
            content: None,
            image: Some(image),
            image_too_large: false,
        }
    }

    fn oversized_image() -> Self {
        Self {
            exists: true,
            binary: true,
            content: None,
            image: None,
            image_too_large: true,
        }
    }
}

/// Raster formats every JustGit webview can render, identified by content
/// signature rather than a user-controlled extension. SVG is intentionally
/// absent: it stays a text source preview, and no markup is injected as an image.
fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 18 && bytes.starts_with(b"BM") {
        // A bare "BM" prefix also starts ordinary prose; a real BMP carries a
        // known DIB header size right after its 14-byte file header.
        let dib_size = u32::from_le_bytes([bytes[14], bytes[15], bytes[16], bytes[17]]);
        if matches!(dib_size, 12 | 40 | 52 | 56 | 64 | 108 | 124) {
            return Some("image/bmp");
        }
    }
    if bytes.len() >= 6 && bytes.starts_with(&[0, 0, 1, 0]) && (bytes[4] != 0 || bytes[5] != 0) {
        return Some("image/x-icon");
    }
    if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && bytes[8..]
            .as_chunks::<4>()
            .0
            .iter()
            .take(8)
            .any(|brand| brand == b"avif" || brand == b"avis")
    {
        return Some("image/avif");
    }
    None
}

/// Turn raw file or blob bytes into a text or image preview. Returns `None`
/// when the bytes are not a recognized raster image, so callers can keep
/// their existing NUL / UTF-8 checks.
fn image_preview_from_bytes(bytes: &[u8]) -> Option<FileContentPreview> {
    let mime = image_mime(bytes)?;
    if bytes.len() > MAX_IMAGE_PREVIEW_BYTES {
        return Some(FileContentPreview::oversized_image());
    }
    use base64::Engine as _;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(FileContentPreview::with_image(ImagePreview {
        mime_type: mime.to_string(),
        data_url: format!("data:{mime};base64,{encoded}"),
    }))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub index: u32,
    pub refname: String,
    pub hash: String,
    pub message: String,
    pub date: String,
}

/// One `git config --local` line, key and raw value.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigEntry {
    pub key: String,
    pub value: String,
}

/// One remote's name and its fetch URL.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUrlEntry {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Default, Clone)]
pub struct RepoLockRegistry {
    locks: Arc<Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>>,
}

impl RepoLockRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn acquire(&self, common_dir: &Path) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.locks.lock().expect("lock registry poisoned");
        let key = common_dir.to_path_buf();
        map.entry(key)
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }
}

pub fn parse_git_version(raw: &str) -> Result<(u32, u32, u32), GitError> {
    let ver_part = raw
        .split_whitespace()
        .find(|tok| tok.chars().next().is_some_and(|c| c.is_ascii_digit()))
        .ok_or_else(|| GitError::InvalidVersionOutput(raw.to_string()))?;
    let mut nums = ver_part.split('.');
    let major = nums
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| GitError::InvalidVersionOutput(raw.to_string()))?;
    let minor = nums
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| GitError::InvalidVersionOutput(raw.to_string()))?;
    let patch = nums
        .next()
        .and_then(|s| {
            let digits: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<u32>().ok()
        })
        .unwrap_or(0);
    Ok((major, minor, patch))
}

pub fn validate_min_version(ver: (u32, u32, u32)) -> Result<(), GitError> {
    if ver < (2, 38, 0) {
        return Err(GitError::UnsupportedVersion {
            found: format!("{}.{}.{}", ver.0, ver.1, ver.2),
        });
    }
    Ok(())
}

const COMMIT_LOG_FORMAT: &str = "--format=%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%aI%x1f%D%x1f%G?%x1e";

/// A diff/log argument that is either a bare object id or a well-formed ref.
fn ensure_ref_arg(rev: &str) -> Result<(), GitError> {
    let plain_object_id =
        (4..=64).contains(&rev.len()) && rev.chars().all(|c| c.is_ascii_hexdigit());
    if plain_object_id {
        return Ok(());
    }
    crate::ops::ensure_ref_name(rev)
}

/// `git blame --porcelain`: full blocks open with a four-field header
/// (`oid orig final num`) followed by metadata up to the `filename` line;
/// a commit already described reappears as a three-field shorthand header
/// followed directly by content lines. Content lines are tab-prefixed.
fn parse_blame_porcelain(stdout: &str) -> Vec<BlameLine> {
    let mut lines = Vec::new();
    let mut authors: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut times: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
    let mut summaries: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    // The block being read: (oid, original line, final line). Multi-line
    // groups advance both counters per content line.
    let mut current: Option<(String, u32, u32)> = None;
    let mut header_mode = false;
    let mut pending_author = String::new();
    let mut pending_time = 0i64;
    let mut pending_summary = String::new();

    for raw in stdout.lines() {
        if let Some(content) = raw.strip_prefix('\t') {
            if let Some((oid, orig, final_line)) = current.take() {
                lines.push(BlameLine {
                    line_no: final_line,
                    commit_hash: oid.clone(),
                    orig_line: orig,
                    author: authors.get(&oid).cloned().unwrap_or_default(),
                    time: times.get(&oid).copied().unwrap_or(0),
                    summary: summaries.get(&oid).cloned().unwrap_or_default(),
                    content: content.to_string(),
                });
                current = Some((oid, orig + 1, final_line + 1));
            }
            continue;
        }
        let tokens: Vec<&str> = raw.split(' ').collect();
        let first = tokens.first().copied().unwrap_or("");
        let is_oid = first.len() == 40 && first.chars().all(|c| c.is_ascii_hexdigit());
        if is_oid && tokens.len() >= 3 {
            let oid = first.to_string();
            let orig: u32 = tokens[1].parse().unwrap_or(0);
            let final_line: u32 = tokens[2].parse().unwrap_or(0);
            current = Some((oid.clone(), orig, final_line));
            if tokens.len() >= 4 {
                // full block: metadata lines follow until the filename line
                header_mode = true;
                pending_author.clear();
                pending_time = 0;
                pending_summary.clear();
            } else {
                // shorthand: this commit's metadata was printed before
                header_mode = false;
            }
            continue;
        }
        if header_mode {
            if let Some(value) = raw.strip_prefix("author ") {
                pending_author = value.to_string();
            } else if let Some(value) = raw.strip_prefix("author-time ") {
                pending_time = value.parse().unwrap_or(0);
            } else if let Some(value) = raw.strip_prefix("summary ") {
                pending_summary = value.to_string();
            } else if raw == "filename" || raw.starts_with("filename ") {
                if let Some((oid, _, _)) = &current {
                    authors.insert(oid.clone(), pending_author.clone());
                    times.insert(oid.clone(), pending_time);
                    summaries.insert(oid.clone(), pending_summary.clone());
                }
                header_mode = false;
            }
        }
    }
    lines
}

fn parse_commit_log(stdout: &str) -> Vec<CommitNode> {
    let mut commits = Vec::new();
    for rec in stdout.split('\x1e') {
        let rec = rec.trim();
        if rec.is_empty() {
            continue;
        }
        let fields: Vec<&str> = rec.split('\x1f').collect();
        if fields.len() < 8 {
            continue;
        }
        let parents = fields[2]
            .split_whitespace()
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();
        let refs = fields[6]
            .split(", ")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();
        let signature = match fields[7].trim() {
            "" | "N" => None,
            other => Some(other.to_string()),
        };
        commits.push(CommitNode {
            hash: fields[0].to_string(),
            short_hash: fields[1].to_string(),
            parents,
            message: fields[3].to_string(),
            author: fields[4].to_string(),
            date: fields[5].to_string(),
            refs,
            signature,
        });
    }
    commits
}

#[derive(Debug, Default, Clone)]
pub struct GitAdapter;

impl GitAdapter {
    pub fn new() -> Self {
        Self
    }

    pub fn run(
        &self,
        cwd: &Path,
        args: &[&str],
        envs: &[(&str, &str)],
    ) -> Result<GitOutput, GitError> {
        let out = self.run_allow_exit(cwd, args, envs)?;
        if out.code != 0 {
            return Err(GitError::CommandFailed {
                code: out.code,
                stderr: out.stderr,
                stdout: out.stdout,
            });
        }
        Ok(out)
    }

    pub fn run_allow_exit(
        &self,
        cwd: &Path,
        args: &[&str],
        envs: &[(&str, &str)],
    ) -> Result<GitOutput, GitError> {
        let raw = self.run_allow_exit_raw(cwd, args, envs)?;
        Ok(GitOutput {
            code: raw.code,
            stdout: String::from_utf8_lossy(&raw.stdout).to_string(),
            stderr: raw.stderr,
        })
    }

    fn run_allow_exit_raw(
        &self,
        cwd: &Path,
        args: &[&str],
        envs: &[(&str, &str)],
    ) -> Result<RawGitOutput, GitError> {
        let output = self.command(cwd, args, envs).output()?;
        let code = output.status.code().unwrap_or(-1);
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        Ok(RawGitOutput {
            code,
            stdout: output.stdout,
            stderr,
        })
    }

    /// Stream `producer`'s output into `consumer`'s stdin
    /// (`git log -p … | git patch-id`) and return what `consumer` printed, so
    /// large diffs never sit in memory.
    pub fn pipe(
        &self,
        cwd: &Path,
        producer: &[&str],
        consumer: &[&str],
        envs: &[(&str, &str)],
    ) -> Result<GitOutput, GitError> {
        let mut source = self.command(cwd, producer, envs);
        source.stdout(Stdio::piped());
        let mut source = source.spawn()?;
        // Ownership moves to the consumer; drop it here so a consumer exit
        // cannot leave us waiting on an open pipe.
        let source_stdout = source
            .stdout
            .take()
            .ok_or_else(|| GitError::ParseError("could not pipe git output".to_string()))?;
        let mut sink = self.command(cwd, consumer, envs);
        sink.stdin(source_stdout)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let output = sink.output()?;
        let _ = source.wait();
        let code = output.status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        Ok(GitOutput {
            code,
            stdout,
            stderr,
        })
    }

    /// Run git with `input` on its stdin (`hash-object --stdin`). The input is
    /// small enough that writing it before reading the output cannot deadlock.
    pub fn run_with_stdin(
        &self,
        cwd: &Path,
        args: &[&str],
        envs: &[(&str, &str)],
        input: &[u8],
    ) -> Result<GitOutput, GitError> {
        let mut child = self
            .command(cwd, args, envs)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input);
        }
        let output = child.wait_with_output()?;
        let code = output.status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        Ok(GitOutput {
            code,
            stdout,
            stderr,
        })
    }

    fn command(&self, cwd: &Path, args: &[&str], envs: &[(&str, &str)]) -> Command {
        let mut cmd = Command::new("git");
        cmd.current_dir(cwd)
            .arg("-c")
            .arg("core.quotepath=false")
            .args(args);
        for (k, v) in envs {
            cmd.env(k, v);
        }
        #[cfg(test)]
        {
            // The Windows runner inherits core.autocrlf=true from the global
            // Git config. Tests write LF fixtures and assert exact contents
            // after checkout/reset, so pin line-ending conversion off for the
            // test process's Git invocations only.
            cmd.env("GIT_CONFIG_COUNT", "1")
                .env("GIT_CONFIG_KEY_0", "core.autocrlf")
                .env("GIT_CONFIG_VALUE_0", "false");
        }
        cmd
    }

    pub fn check_version(&self) -> Result<GitVersion, GitError> {
        let out = self.run(Path::new("."), &["--version"], &[])?;
        let raw = out.stdout.trim().to_string();
        let (major, minor, patch) = parse_git_version(&raw)?;
        validate_min_version((major, minor, patch))?;
        Ok(GitVersion {
            major,
            minor,
            patch,
            raw,
        })
    }

    /// `git init -b main`. Running it on an existing repository is safe:
    /// git reinitializes the admin files and keeps every ref.
    pub fn init_repository(&self, path: &Path) -> Result<PathBuf, GitError> {
        std::fs::create_dir_all(path)?;
        self.run(path, &["init", "-b", "main"], &[])?;
        Ok(std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()))
    }

    pub fn get_common_dir(&self, repo_path: &Path) -> Result<PathBuf, GitError> {
        let out = self.run(repo_path, &["rev-parse", "--git-common-dir"], &[])?;
        let raw = PathBuf::from(out.stdout.trim());
        let resolved = if raw.is_absolute() {
            raw
        } else {
            repo_path.join(raw)
        };
        Ok(std::fs::canonicalize(&resolved).unwrap_or(resolved))
    }

    pub fn get_git_dir(&self, worktree_path: &Path) -> Result<PathBuf, GitError> {
        let out = self.run(worktree_path, &["rev-parse", "--git-dir"], &[])?;
        let raw = PathBuf::from(out.stdout.trim());
        let resolved = if raw.is_absolute() {
            raw
        } else {
            worktree_path.join(raw)
        };
        Ok(std::fs::canonicalize(&resolved).unwrap_or(resolved))
    }

    pub fn detect_operation_in_progress(
        &self,
        worktree_path: &Path,
    ) -> Result<OperationInProgress, GitError> {
        let git_dir = self.get_git_dir(worktree_path)?;
        if git_dir.join("MERGE_HEAD").exists() {
            Ok(OperationInProgress::Merge)
        } else if git_dir.join("SQUASH_MSG").exists() {
            Ok(OperationInProgress::SquashMerge)
        } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
            Ok(OperationInProgress::CherryPick)
        } else if git_dir.join("REVERT_HEAD").exists() {
            Ok(OperationInProgress::Revert)
        } else if git_dir.join("rebase-apply").join("applying").exists() {
            Ok(OperationInProgress::Am)
        } else if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
            Ok(OperationInProgress::Rebase)
        } else {
            Ok(OperationInProgress::None)
        }
    }

    pub fn status(&self, worktree_path: &Path) -> Result<WorktreeStatus, GitError> {
        let out = self.run(
            worktree_path,
            &["status", "--porcelain=v2", "--branch", "-z", "-uall"],
            &[],
        )?;
        let mut branch = None;
        let mut head_oid = None;
        let mut ahead = 0;
        let mut behind = 0;
        let mut files = Vec::new();
        let mut has_conflicts = false;

        let mut records = out.stdout.split('\0').filter(|s| !s.is_empty());
        while let Some(rec) = records.next() {
            if let Some(rest) = rec.strip_prefix("# branch.head ") {
                if rest != "(detached)" {
                    branch = Some(rest.to_string());
                }
            } else if let Some(rest) = rec.strip_prefix("# branch.oid ") {
                if rest != "(initial)" {
                    head_oid = Some(rest.to_string());
                }
            } else if let Some(rest) = rec.strip_prefix("# branch.ab ") {
                for tok in rest.split_whitespace() {
                    if let Some(a) = tok.strip_prefix('+') {
                        ahead = a.parse::<u32>().unwrap_or(0);
                    } else if let Some(b) = tok.strip_prefix('-') {
                        behind = b.parse::<u32>().unwrap_or(0);
                    }
                }
            } else if let Some(path) = rec.strip_prefix("? ") {
                files.push(FileStatusEntry {
                    path: path.to_string(),
                    index_status: '?',
                    worktree_status: '?',
                    untracked: true,
                    unmerged: false,
                });
            } else if rec.starts_with("1 ") {
                let parts: Vec<&str> = rec.splitn(9, ' ').collect();
                if parts.len() == 9 {
                    let xy: Vec<char> = parts[1].chars().collect();
                    files.push(FileStatusEntry {
                        path: parts[8].to_string(),
                        index_status: xy.first().copied().unwrap_or('.'),
                        worktree_status: xy.get(1).copied().unwrap_or('.'),
                        untracked: false,
                        unmerged: false,
                    });
                }
            } else if rec.starts_with("2 ") {
                let parts: Vec<&str> = rec.splitn(10, ' ').collect();
                if parts.len() == 10 {
                    let xy: Vec<char> = parts[1].chars().collect();
                    let _orig_path = records.next();
                    files.push(FileStatusEntry {
                        path: parts[9].to_string(),
                        index_status: xy.first().copied().unwrap_or('.'),
                        worktree_status: xy.get(1).copied().unwrap_or('.'),
                        untracked: false,
                        unmerged: false,
                    });
                }
            } else if rec.starts_with("u ") {
                let parts: Vec<&str> = rec.splitn(11, ' ').collect();
                if parts.len() == 11 {
                    let xy: Vec<char> = parts[1].chars().collect();
                    has_conflicts = true;
                    files.push(FileStatusEntry {
                        path: parts[10].to_string(),
                        index_status: xy.first().copied().unwrap_or('U'),
                        worktree_status: xy.get(1).copied().unwrap_or('U'),
                        untracked: false,
                        unmerged: true,
                    });
                }
            }
        }

        let operation_in_progress = self.detect_operation_in_progress(worktree_path)?;
        Ok(WorktreeStatus {
            branch,
            head_oid,
            ahead,
            behind,
            files,
            has_conflicts,
            operation_in_progress,
        })
    }

    pub fn list_branches(&self, repo_path: &Path) -> Result<Vec<BranchInfo>, GitError> {
        let worktrees = self.list_worktrees_raw(repo_path)?;
        let out = self.run(
            repo_path,
            &[
                "for-each-ref",
                "--format=%(refname:short)\t%(objectname)\t%(HEAD)\t%(upstream:short)\t%(committerdate:unix)",
                "refs/heads",
            ],
            &[],
        )?;
        let mut branches = Vec::new();
        for line in out.stdout.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            let name = cols.first().copied().unwrap_or("").to_string();
            let head_oid = cols.get(1).copied().unwrap_or("").to_string();
            let is_current = cols.get(2).copied().unwrap_or("") == "*";
            let upstream = cols
                .get(3)
                .copied()
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let committed_at = cols
                .get(4)
                .and_then(|s| s.trim().parse::<i64>().ok())
                .unwrap_or(0);
            let checked_out_in = worktrees
                .iter()
                .find(|w| w.branch.as_deref() == Some(name.as_str()))
                .map(|w| w.path.clone());
            branches.push(BranchInfo {
                name,
                head_oid,
                is_current,
                upstream,
                checked_out_in,
                committed_at,
            });
        }
        Ok(branches)
    }

    fn list_worktrees_raw(&self, repo_path: &Path) -> Result<Vec<WorktreeInfo>, GitError> {
        let out = self.run(repo_path, &["worktree", "list", "--porcelain"], &[])?;
        let mut worktrees = Vec::new();
        let mut cur_path: Option<PathBuf> = None;
        let mut cur_head = String::new();
        let mut cur_branch: Option<String> = None;
        let mut cur_bare = false;
        let mut cur_locked = false;

        let flush = |worktrees: &mut Vec<WorktreeInfo>,
                     cur_path: &mut Option<PathBuf>,
                     cur_head: &mut String,
                     cur_branch: &mut Option<String>,
                     cur_bare: &mut bool,
                     cur_locked: &mut bool| {
            if let Some(path) = cur_path.take() {
                let is_main = worktrees.is_empty();
                worktrees.push(WorktreeInfo {
                    path,
                    head_oid: std::mem::take(cur_head),
                    branch: cur_branch.take(),
                    is_main,
                    is_bare: *cur_bare,
                    locked: std::mem::take(cur_locked),
                    is_dirty: false,
                    dirty_count: 0,
                    committed_at: 0,
                });
                *cur_bare = false;
            }
        };

        for line in out.stdout.lines() {
            if line.trim().is_empty() {
                flush(
                    &mut worktrees,
                    &mut cur_path,
                    &mut cur_head,
                    &mut cur_branch,
                    &mut cur_bare,
                    &mut cur_locked,
                );
            } else if let Some(p) = line.strip_prefix("worktree ") {
                let path = PathBuf::from(p);
                cur_path = Some(std::fs::canonicalize(&path).unwrap_or(path));
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                cur_head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                cur_branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
            } else if line == "bare" {
                cur_bare = true;
            } else if line == "locked" || line.starts_with("locked ") {
                cur_locked = true;
            }
        }
        flush(
            &mut worktrees,
            &mut cur_path,
            &mut cur_head,
            &mut cur_branch,
            &mut cur_bare,
            &mut cur_locked,
        );
        Ok(worktrees)
    }

    /// Per-commit history of one file, rename-aware (`--follow`).
    pub fn get_file_history(
        &self,
        repo_path: &Path,
        file_path: &str,
        limit: usize,
    ) -> Result<Vec<CommitNode>, GitError> {
        Self::validate_relative_file_path(file_path)?;
        let max_arg = format!("-n{}", limit);
        let out = self.run_allow_exit(
            repo_path,
            &[
                "log",
                "--follow",
                &max_arg,
                COMMIT_LOG_FORMAT,
                "--",
                file_path,
            ],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        Ok(parse_commit_log(&out.stdout))
    }

    /// `git blame --porcelain` for one file, against the worktree by default
    /// or a commit when `commit_hash` is given. Uncommitted lines carry the
    /// all-zero oid and a "Not Committed Yet" author.
    pub fn get_blame(
        &self,
        repo_path: &Path,
        file_path: &str,
        commit_hash: Option<&str>,
    ) -> Result<Vec<BlameLine>, GitError> {
        Self::validate_relative_file_path(file_path)?;
        if let Some(hash) = commit_hash {
            crate::ops::ensure_oid(hash)?;
        }
        let mut args: Vec<&str> = vec!["blame", "--porcelain"];
        if let Some(hash) = commit_hash {
            args.push(hash);
        }
        args.push("--");
        args.push(file_path);
        let out = self.run(repo_path, &args, &[])?;
        Ok(parse_blame_porcelain(&out.stdout))
    }

    /// The branch's movement history (`git log -g HEAD`), newest first.
    pub fn get_reflog(&self, repo_path: &Path, limit: usize) -> Result<Vec<ReflogEntry>, GitError> {
        let max_arg = format!("-n{}", limit);
        let out = self.run_allow_exit(
            repo_path,
            &["log", "-g", &max_arg, "--format=%gd%x1f%H%x1f%gs", "HEAD"],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut entries = Vec::new();
        for line in out.stdout.lines() {
            let cols: Vec<&str> = line.split('\x1f').collect();
            if cols.len() < 3 {
                continue;
            }
            entries.push(ReflogEntry {
                selector: cols[0].to_string(),
                oid: cols[1].to_string(),
                action: cols[2].to_string(),
            });
        }
        Ok(entries)
    }

    /// What separates two refs: the commits only `head` reaches, and the
    /// files changed from the merge base (`base...head`).
    pub fn compare_refs(
        &self,
        repo_path: &Path,
        base: &str,
        head: &str,
    ) -> Result<CompareResult, GitError> {
        ensure_ref_arg(base)?;
        ensure_ref_arg(head)?;
        let log_out = self.run_allow_exit(
            repo_path,
            &["log", &format!("{}..{}", base, head), COMMIT_LOG_FORMAT],
            &[],
        )?;
        let commits = if log_out.code == 0 {
            parse_commit_log(&log_out.stdout)
        } else {
            Vec::new()
        };
        let diff_out = self.run_allow_exit(
            repo_path,
            &["diff", "--name-status", &format!("{}...{}", base, head)],
            &[],
        )?;
        let mut files = Vec::new();
        if diff_out.code == 0 {
            for line in diff_out.stdout.lines() {
                let mut parts = line.splitn(2, '\t');
                if let (Some(status), Some(path)) = (parts.next(), parts.next()) {
                    files.push(CommitFileEntry {
                        path: path.to_string(),
                        status: status.to_string(),
                    });
                }
            }
        }
        Ok(CompareResult { commits, files })
    }

    pub fn list_worktrees(&self, repo_path: &Path) -> Result<Vec<WorktreeInfo>, GitError> {
        let mut wts = self.list_worktrees_raw(repo_path)?;
        let mut dated: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
        for wt in &mut wts {
            if !wt.is_bare && wt.path.exists() {
                if let Ok(st) = self.status(&wt.path) {
                    wt.dirty_count = st.files.len();
                    wt.is_dirty = !st.files.is_empty();
                }
            }
            if !wt.head_oid.is_empty() {
                wt.committed_at = *dated
                    .entry(wt.head_oid.clone())
                    .or_insert_with(|| self.commit_timestamp(repo_path, &wt.head_oid));
            }
        }
        Ok(wts)
    }

    /// Committer date of a commit in unix seconds; 0 when it cannot be read.
    fn commit_timestamp(&self, repo_path: &Path, oid: &str) -> i64 {
        let Ok(out) = self.run_allow_exit(repo_path, &["show", "-s", "--format=%ct", oid], &[])
        else {
            return 0;
        };
        if out.code != 0 {
            return 0;
        }
        out.stdout.trim().parse::<i64>().unwrap_or(0)
    }

    pub fn list_commits(
        &self,
        repo_path: &Path,
        limit: usize,
    ) -> Result<Vec<CommitNode>, GitError> {
        let max_arg = format!("-n{}", limit);
        let out = self.run_allow_exit(
            repo_path,
            &["log", "--all", &max_arg, "--topo-order", COMMIT_LOG_FORMAT],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        Ok(parse_commit_log(&out.stdout))
    }

    /// The non-merge commits between `upstream` and `head`, oldest first —
    /// the pool an interactive rebase reorders, rewrites or drops.
    pub fn list_commits_between(
        &self,
        repo_path: &Path,
        upstream: &str,
        head: &str,
    ) -> Result<Vec<CommitNode>, GitError> {
        ensure_ref_arg(upstream)?;
        ensure_ref_arg(head)?;
        let range = format!("{upstream}..{head}");
        let out = self.run_allow_exit(
            repo_path,
            &[
                "log",
                "--reverse",
                "--topo-order",
                "--no-merges",
                COMMIT_LOG_FORMAT,
                &range,
            ],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        Ok(parse_commit_log(&out.stdout))
    }

    /// History-wide commit search: message and author matches plus an exact
    /// hash (a unique prefix resolves too), newest first, one page at a time.
    pub fn search_commits(
        &self,
        repo_path: &Path,
        query: &str,
        limit: usize,
        offset: usize,
    ) -> Result<Vec<CommitNode>, GitError> {
        let q = query.trim();
        if q.is_empty() {
            let all = self.list_commits(repo_path, offset.saturating_add(limit))?;
            return Ok(all.into_iter().skip(offset).collect());
        }
        let max_arg = format!("-n{}", offset.saturating_add(limit).max(1));
        let mut hits: Vec<CommitNode> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        let push_all = |stdout: &str,
                        hits: &mut Vec<CommitNode>,
                        seen: &mut std::collections::HashSet<String>| {
            for node in parse_commit_log(stdout) {
                if seen.insert(node.hash.clone()) {
                    hits.push(node);
                }
            }
        };
        for selector in [format!("--grep={q}"), format!("--author={q}")] {
            let out = self.run_allow_exit(
                repo_path,
                &["log", "--all", "-i", &selector, &max_arg, COMMIT_LOG_FORMAT],
                &[],
            )?;
            if out.code == 0 {
                push_all(&out.stdout, &mut hits, &mut seen);
            }
        }
        // An exact or unique hash prefix lands as its own hit, newest-first
        // position determined after the merge by sorting below.
        let is_hex = (4..=64).contains(&q.len()) && q.chars().all(|c| c.is_ascii_hexdigit());
        if is_hex {
            let resolved =
                self.run_allow_exit(repo_path, &["rev-parse", "--verify", "--quiet", q], &[])?;
            if resolved.code == 0 {
                let oid = resolved.stdout.trim().to_string();
                if !oid.is_empty() {
                    let out = self.run_allow_exit(
                        repo_path,
                        &["log", "-1", COMMIT_LOG_FORMAT, &oid],
                        &[],
                    )?;
                    push_all(&out.stdout, &mut hits, &mut seen);
                }
            }
        }
        hits.sort_by(|a, b| b.date.cmp(&a.date));
        Ok(hits.into_iter().skip(offset).take(limit).collect())
    }

    pub fn get_file_diff(
        &self,
        worktree_path: &Path,
        file_path: &str,
        staged: bool,
    ) -> Result<String, GitError> {
        self.get_file_diff_with_context(worktree_path, file_path, staged, false)
    }

    pub fn get_file_diff_with_context(
        &self,
        worktree_path: &Path,
        file_path: &str,
        staged: bool,
        full_context: bool,
    ) -> Result<String, GitError> {
        let rel_path = Path::new(file_path);
        if rel_path.is_absolute()
            || rel_path.components().any(|c| {
                matches!(
                    c,
                    std::path::Component::ParentDir
                        | std::path::Component::RootDir
                        | std::path::Component::Prefix(_)
                )
            })
        {
            return Err(GitError::ParseError(format!(
                "invalid file path: {}",
                file_path
            )));
        }
        let mut args = vec!["diff"];
        if staged {
            args.push("--cached");
        }
        if full_context {
            args.push("--unified=999999");
        }
        args.push("--");
        args.push(file_path);
        let out = self.run_allow_exit(worktree_path, &args, &[])?;
        if !out.stdout.is_empty() {
            return Ok(out.stdout);
        }
        if staged {
            return Ok(String::new());
        }
        // Check if untracked file -> render synthetic diff preview
        let full = worktree_path.join(rel_path);
        if full.is_file() {
            if let Ok(content) = std::fs::read_to_string(&full) {
                let lines: Vec<String> = content.lines().map(|l| format!("+{}", l)).collect();
                return Ok(format!(
                    "--- /dev/null\n+++ b/{}\n@@ -0,0 +1,{} @@\n{}",
                    file_path,
                    lines.len(),
                    lines.join("\n")
                ));
            }
        }
        Ok(String::new())
    }

    /// The first parent of a commit, or None for a root. Clean merges have
    /// no useful default diff — both `git show` and `diff-tree` print the
    /// empty combined diff — so callers diff against this parent instead.
    fn first_parent_of(
        &self,
        repo_path: &Path,
        commit_hash: &str,
    ) -> Result<Option<String>, GitError> {
        let out = self.run(
            repo_path,
            &["rev-list", "--parents", "-n", "1", commit_hash],
            &[],
        )?;
        let mut oids = out.stdout.split_whitespace();
        oids.next();
        Ok(oids.next().map(String::from))
    }

    pub fn get_commit_files(
        &self,
        repo_path: &Path,
        commit_hash: &str,
    ) -> Result<Vec<CommitFileEntry>, GitError> {
        // A merge shows what it brought onto the first parent; the default
        // diff-tree output for merges is the (usually empty) combined diff.
        let out = if let Some(parent) = self.first_parent_of(repo_path, commit_hash)? {
            self.run(
                repo_path,
                &[
                    "diff-tree",
                    "--no-commit-id",
                    "--name-status",
                    "-r",
                    &parent,
                    commit_hash,
                ],
                &[],
            )?
        } else {
            self.run(
                repo_path,
                &[
                    "diff-tree",
                    "--no-commit-id",
                    "--name-status",
                    "-r",
                    "--root",
                    commit_hash,
                ],
                &[],
            )?
        };
        let mut files = Vec::new();
        for line in out.stdout.lines() {
            let mut parts = line.splitn(2, '\t');
            if let (Some(status), Some(path)) = (parts.next(), parts.next()) {
                files.push(CommitFileEntry {
                    path: path.to_string(),
                    status: status.to_string(),
                });
            }
        }
        Ok(files)
    }

    pub fn get_commit_diff(
        &self,
        repo_path: &Path,
        commit_hash: &str,
        file_path: &str,
    ) -> Result<String, GitError> {
        self.get_commit_diff_with_context(repo_path, commit_hash, file_path, false)
    }

    pub fn get_commit_diff_with_context(
        &self,
        repo_path: &Path,
        commit_hash: &str,
        file_path: &str,
        full_context: bool,
    ) -> Result<String, GitError> {
        // `git show` prints the empty combined diff for a clean merge; diff
        // against the first parent so the merge's own changes show up.
        let parent = self.first_parent_of(repo_path, commit_hash)?;
        let mut args: Vec<&str> = match parent.as_deref() {
            Some(parent) => {
                let mut args = vec!["diff"];
                if full_context {
                    args.push("--unified=999999");
                }
                args.push(parent);
                args.push(commit_hash);
                args
            }
            None => {
                let mut args = vec!["show", "--format="];
                if full_context {
                    args.push("--unified=999999");
                }
                args.push(commit_hash);
                args
            }
        };
        args.push("--");
        args.push(file_path);
        let out = self.run_allow_exit(repo_path, &args, &[])?;
        Ok(out.stdout)
    }

    fn validate_relative_file_path(file_path: &str) -> Result<(), GitError> {
        super::paths::ensure_relative(file_path)
    }

    /// The whole commit message, subject and body. Amend replaces the entire
    /// message, so the form has to start from this rather than the subject.
    pub fn get_commit_message(
        &self,
        repo_path: &Path,
        commit_hash: &str,
    ) -> Result<String, GitError> {
        crate::ops::ensure_oid(commit_hash)?;
        let out = self.run(repo_path, &["log", "-1", "--format=%B", commit_hash], &[])?;
        Ok(out.stdout.trim_end().to_string())
    }

    pub fn get_worktree_file_content(
        &self,
        worktree_path: &Path,
        file_path: &str,
    ) -> Result<FileContentPreview, GitError> {
        Self::validate_relative_file_path(file_path)?;
        let full = worktree_path.join(file_path);
        if !full.is_file() {
            return Ok(FileContentPreview::missing());
        }
        // Avoid loading a multi-hundred-megabyte image just to reject it.
        if std::fs::metadata(&full)?.len() > MAX_IMAGE_PREVIEW_BYTES as u64 {
            use std::io::Read as _;
            let mut head = [0u8; 64];
            let mut file = std::fs::File::open(&full)?;
            let read = file.read(&mut head)?;
            if image_mime(&head[..read]).is_some() {
                return Ok(FileContentPreview::oversized_image());
            }
        }
        let bytes = std::fs::read(&full)?;
        if let Some(preview) = image_preview_from_bytes(&bytes) {
            return Ok(preview);
        }
        if bytes.contains(&0) {
            return Ok(FileContentPreview::binary());
        }
        match String::from_utf8(bytes) {
            Ok(content) => Ok(FileContentPreview::text(content)),
            Err(_) => Ok(FileContentPreview::binary()),
        }
    }

    pub fn get_commit_file_content(
        &self,
        repo_path: &Path,
        commit_hash: &str,
        file_path: &str,
    ) -> Result<FileContentPreview, GitError> {
        Self::validate_relative_file_path(file_path)?;
        let spec = format!("{}:{}", commit_hash, file_path);
        let out = self.run_allow_exit_raw(repo_path, &["cat-file", "-p", &spec], &[])?;
        if out.code != 0 {
            return Ok(FileContentPreview::missing());
        }
        if let Some(preview) = image_preview_from_bytes(&out.stdout) {
            return Ok(preview);
        }
        if out.stdout.contains(&0) {
            return Ok(FileContentPreview::binary());
        }
        match String::from_utf8(out.stdout) {
            Ok(content) => Ok(FileContentPreview::text(content)),
            Err(_) => Ok(FileContentPreview::binary()),
        }
    }

    pub fn list_remotes(&self, repo_path: &Path) -> Result<Vec<String>, GitError> {
        let out = self.run_allow_exit(repo_path, &["remote"], &[])?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        Ok(out
            .stdout
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect())
    }

    /// Each remote's fetch URL, one entry per remote in `git remote -v` order.
    pub fn list_remote_urls(&self, repo_path: &Path) -> Result<Vec<RemoteUrlEntry>, GitError> {
        let out = self.run_allow_exit(repo_path, &["remote", "-v"], &[])?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut entries = Vec::new();
        let mut seen = std::collections::BTreeSet::new();
        for line in out.stdout.lines() {
            // "name<TAB>url (fetch)" / "(push)" — keep the fetch row only.
            let Some((name, rest)) = line.split_once('\t') else {
                continue;
            };
            let Some(url) = rest.strip_suffix(" (fetch)") else {
                continue;
            };
            if seen.insert(name.to_string()) {
                entries.push(RemoteUrlEntry {
                    name: name.to_string(),
                    url: url.to_string(),
                });
            }
        }
        Ok(entries)
    }

    /// The most recent distinct full commit messages, newest first — what the
    /// commit box offers for reuse. Blank bodies are skipped.
    pub fn recent_commit_messages(
        &self,
        repo_path: &Path,
        limit: usize,
    ) -> Result<Vec<String>, GitError> {
        let out = self.run_allow_exit(repo_path, &["log", "-n", "50", "--format=%B", "-z"], &[])?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut seen = std::collections::BTreeSet::new();
        let mut messages = Vec::new();
        for raw in out.stdout.split('\0') {
            let message = raw.trim_end_matches('\n').trim().to_string();
            if message.is_empty() || !seen.insert(message.clone()) {
                continue;
            }
            messages.push(message);
            if messages.len() >= limit {
                break;
            }
        }
        Ok(messages)
    }

    /// The repository's local config as key/value pairs, in file order. A key
    /// set more than once (same key in include files) shows up repeatedly.
    pub fn get_local_config(&self, repo_path: &Path) -> Result<Vec<ConfigEntry>, GitError> {
        let out = self.run_allow_exit(repo_path, &["config", "--local", "--list"], &[])?;
        if out.code != 0 {
            // A fresh repository may have no config file at all.
            return Ok(Vec::new());
        }
        let mut entries = Vec::new();
        for line in out.stdout.lines() {
            if line.is_empty() {
                continue;
            }
            let (key, value) = match line.split_once('=') {
                Some((k, v)) => (k.to_string(), v.to_string()),
                // `--list` always prints key=value; a bare line is a boolean
                // key with an implicit true.
                None => (line.to_string(), "true".to_string()),
            };
            entries.push(ConfigEntry { key, value });
        }
        Ok(entries)
    }

    /// Local tags, lightweight and annotated, in git's natural order.
    pub fn list_tags(&self, repo_path: &Path) -> Result<Vec<TagEntry>, GitError> {
        // for-each-ref's --format does not expand %xNN escapes; tabs are safe
        // because ref names cannot contain control characters.
        let out = self.run_allow_exit(
            repo_path,
            &[
                "for-each-ref",
                "--format=%(refname:short)\t%(objectname)\t%(objecttype)\t%(*objectname)",
                "refs/tags",
            ],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut tags = Vec::new();
        for line in out.stdout.lines() {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 3 {
                continue;
            }
            let name = cols[0].to_string();
            if name.is_empty() {
                continue;
            }
            let annotated = cols[2] == "tag";
            let oid = cols[1].to_string();
            let deref = cols.get(3).copied().unwrap_or("");
            let target_oid = if annotated && !deref.is_empty() {
                deref.to_string()
            } else {
                oid.clone()
            };
            tags.push(TagEntry {
                name,
                oid,
                annotated,
                target_oid,
            });
        }
        Ok(tags)
    }

    pub fn list_remote_branches(
        &self,
        repo_path: &Path,
    ) -> Result<Vec<RemoteBranchInfo>, GitError> {
        let out = self.run_allow_exit(
            repo_path,
            &[
                "for-each-ref",
                "--format=%(refname:short)\t%(objectname)\t%(symref)",
                "refs/remotes",
            ],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut branches = Vec::new();
        for line in out.stdout.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            let name = cols.first().copied().unwrap_or("").to_string();
            let head_oid = cols.get(1).copied().unwrap_or("").to_string();
            let symref = cols.get(2).copied().unwrap_or("");
            if name.is_empty() || name.ends_with("/HEAD") || !symref.is_empty() {
                continue;
            }
            let Some((remote, branch)) = name.split_once('/') else {
                continue;
            };
            let remote = remote.to_string();
            let branch = branch.to_string();
            branches.push(RemoteBranchInfo {
                name,
                remote,
                branch,
                head_oid,
            });
        }
        Ok(branches)
    }

    /// The patch a stash carries, untracked files included, for the stash
    /// panel's preview. An empty stash diff is an empty string, not an error.
    pub fn get_stash_diff(&self, repo_path: &Path, index: u32) -> Result<String, GitError> {
        let stash = crate::ops::stash_ref(index);
        let out = self.run_allow_exit(
            repo_path,
            &["stash", "show", "-p", "--include-untracked", &stash],
            &[],
        )?;
        Ok(out.stdout)
    }

    pub fn list_stashes(&self, repo_path: &Path) -> Result<Vec<StashEntry>, GitError> {
        let out = self.run_allow_exit(
            repo_path,
            &["stash", "list", "--format=%gd%x1f%H%x1f%gs%x1f%aI"],
            &[],
        )?;
        if out.code != 0 {
            return Ok(Vec::new());
        }
        let mut stashes = Vec::new();
        for line in out.stdout.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let cols: Vec<&str> = line.split('\x1f').collect();
            if cols.len() < 4 {
                continue;
            }
            let refname = cols[0].to_string();
            let index = refname
                .trim_start_matches("stash@{")
                .trim_end_matches('}')
                .parse::<u32>()
                .unwrap_or(0);
            stashes.push(StashEntry {
                index,
                refname,
                hash: cols[1].to_string(),
                message: cols[2].to_string(),
                date: cols[3].to_string(),
            });
        }
        Ok(stashes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn check_version_accepts_2_38_and_rejects_older() {
        assert!(parse_git_version("git version 2.54.0 (Apple Git-157)").unwrap() >= (2, 38, 0));
        assert!(validate_min_version((2, 37, 9)).is_err());
        assert!(validate_min_version((2, 38, 0)).is_ok());
    }

    #[test]
    fn merge_commits_show_the_first_parent_diff_instead_of_an_empty_combined_one() {
        let tmp = TempDir::new().unwrap();
        let adapter = GitAdapter::new();
        let dir = tmp.path();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("base.txt"), "base\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        // A clean merge of a side branch into main.
        adapter
            .run(dir, &["switch", "-c", "feat/side"], &[])
            .unwrap();
        std::fs::write(dir.join("side.txt"), "side\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "side work"], &[])
            .unwrap();
        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("main.txt"), "main\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "main work"], &[])
            .unwrap();
        adapter
            .run(dir, &["merge", "--no-ff", "--no-edit", "feat/side"], &[])
            .unwrap();
        let merge = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let parents = adapter
            .run(dir, &["rev-list", "--parents", "-n", "1", &merge], &[])
            .unwrap();
        assert_eq!(parents.stdout.split_whitespace().count(), 3, "a real merge");

        // Before the fix both calls came back empty for merge commits.
        let files = adapter.get_commit_files(dir, &merge).unwrap();
        let names: Vec<_> = files.iter().map(|f| f.path.as_str()).collect();
        assert!(
            names.contains(&"side.txt"),
            "merge brings side.txt: {names:?}"
        );
        assert!(!names.contains(&"main.txt"), "main.txt predates the merge");

        let diff = adapter.get_commit_diff(dir, &merge, "side.txt").unwrap();
        assert!(
            diff.contains("+side"),
            "diff shows the added line: {diff:?}"
        );

        // A regular commit keeps its exact single-parent diff.
        let head = adapter
            .run(dir, &["rev-parse", "HEAD~1"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let files = adapter.get_commit_files(dir, &head).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "main.txt");
    }

    #[test]
    fn status_parses_chinese_and_space_filenames_without_shell_splitting() {
        let tmp = TempDir::new().unwrap();
        let adapter = GitAdapter::new();
        let dir = tmp.path();
        adapter.run(dir, &["init", "-b", "main"], &[]).unwrap();
        adapter
            .run(dir, &["config", "user.email", "test@justgit.dev"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(dir.join("README.md"), "init\n").unwrap();
        adapter.run(dir, &["add", "README.md"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        let sub = dir.join("中文 目录");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("file with space.txt"), "hello\n").unwrap();

        let status = adapter.status(dir).unwrap();
        assert_eq!(status.files.len(), 1);
        assert_eq!(status.files[0].path, "中文 目录/file with space.txt");
    }

    #[test]
    fn list_worktrees_and_branches_returns_main_and_linked_worktree() {
        let tmp = TempDir::new().unwrap();
        let adapter = GitAdapter::new();
        let main_dir = tmp.path().join("main-repo");
        let wt_dir = tmp.path().join("wt-feat-a");
        std::fs::create_dir_all(&main_dir).unwrap();

        adapter
            .run(&main_dir, &["init", "-b", "main"], &[])
            .unwrap();
        adapter
            .run(
                &main_dir,
                &["config", "user.email", "test@justgit.dev"],
                &[],
            )
            .unwrap();
        adapter
            .run(&main_dir, &["config", "user.name", "JustGit Test"], &[])
            .unwrap();
        std::fs::write(main_dir.join("a.txt"), "1\n").unwrap();
        adapter.run(&main_dir, &["add", "a.txt"], &[]).unwrap();
        adapter
            .run(&main_dir, &["commit", "-m", "init"], &[])
            .unwrap();
        adapter
            .run(
                &main_dir,
                &["worktree", "add", "-b", "feat/a", wt_dir.to_str().unwrap()],
                &[],
            )
            .unwrap();

        let branches = adapter.list_branches(&main_dir).unwrap();
        let worktrees = adapter.list_worktrees(&main_dir).unwrap();
        assert_eq!(branches.len(), 2);
        assert_eq!(worktrees.len(), 2);
        assert!(worktrees
            .iter()
            .any(|w| w.branch.as_deref() == Some("feat/a")));
        // The sidebar sorts on these, so every ref and worktree must carry one.
        assert!(branches.iter().all(|b| b.committed_at > 0));
        assert!(worktrees.iter().all(|w| w.committed_at > 0));
    }

    #[test]
    fn get_file_diff_rejects_path_traversal_and_shows_staged_diff() {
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
        std::fs::write(dir.join("a.txt"), "v1\n").unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        assert!(adapter.get_file_diff(dir, "../etc/passwd", false).is_err());
        assert!(adapter.get_file_diff(dir, "/etc/passwd", false).is_err());

        std::fs::write(dir.join("a.txt"), "v2\n").unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        let diff = adapter.get_file_diff(dir, "a.txt", true).unwrap();
        assert!(diff.contains("-v1"));
        assert!(diff.contains("+v2"));
    }

    #[test]
    fn full_context_diff_includes_the_whole_file() {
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
        let original = "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nline10\n";
        std::fs::write(dir.join("a.txt"), original).unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        let updated = "line1\nline2\nline3\nline4\nchanged5\nline6\nline7\nline8\nline9\nline10\n";
        std::fs::write(dir.join("a.txt"), updated).unwrap();
        let small = adapter.get_file_diff(dir, "a.txt", false).unwrap();
        let full = adapter
            .get_file_diff_with_context(dir, "a.txt", false, true)
            .unwrap();
        assert!(!small.contains("\n line1\n"));
        assert!(full.contains("\n line1\n"));
        assert!(full.contains("\n line10\n"));
        assert!(full.contains("-line5\n"));
        assert!(full.contains("+changed5\n"));

        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "change"], &[]).unwrap();
        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let commit_full = adapter
            .get_commit_diff_with_context(dir, &head, "a.txt", true)
            .unwrap();
        assert!(commit_full.contains("\n line1\n"));
        assert!(commit_full.contains("\n line10\n"));
        assert!(commit_full.contains("+changed5\n"));
    }

    #[test]
    fn file_content_preview_reads_worktree_and_commit_versions() {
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
        std::fs::write(dir.join("note.md"), "# v1\n").unwrap();
        std::fs::write(dir.join("blob.bin"), [0u8, 1, 2, 3]).unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();
        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        std::fs::write(dir.join("note.md"), "# v2\n").unwrap();
        let wt = adapter.get_worktree_file_content(dir, "note.md").unwrap();
        assert!(wt.exists);
        assert!(!wt.binary);
        assert_eq!(wt.content.as_deref(), Some("# v2\n"));

        let old = adapter
            .get_commit_file_content(dir, &head, "note.md")
            .unwrap();
        assert_eq!(old.content.as_deref(), Some("# v1\n"));

        let bin = adapter
            .get_commit_file_content(dir, &head, "blob.bin")
            .unwrap();
        assert!(bin.exists);
        assert!(bin.binary);
        assert!(bin.content.is_none());

        let missing = adapter
            .get_commit_file_content(dir, &head, "missing.txt")
            .unwrap();
        assert!(!missing.exists);
        assert!(adapter
            .get_worktree_file_content(dir, "../etc/passwd")
            .is_err());
    }

    #[test]
    fn image_mime_recognizes_common_raster_headers() {
        assert_eq!(image_mime(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(image_mime(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(image_mime(b"GIF87arest"), Some("image/gif"));
        assert_eq!(image_mime(b"GIF89arest"), Some("image/gif"));
        assert_eq!(image_mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        let mut bmp = vec![0u8; 18];
        bmp[..2].copy_from_slice(b"BM");
        bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
        assert_eq!(image_mime(&bmp), Some("image/bmp"));
        assert_eq!(image_mime(b"BMW owner's manual"), None);
        assert_eq!(image_mime(&[0, 0, 1, 0, 1, 0]), Some("image/x-icon"));
        assert_eq!(image_mime(&[0, 0, 1, 0, 0, 0]), None);
        assert_eq!(image_mime(b"\0\0\0\x1cftypavifrest"), Some("image/avif"));
        assert_eq!(image_mime(b"plain text"), None);
        assert_eq!(image_mime(b""), None);
    }

    #[test]
    fn file_content_preview_embeds_worktree_and_commit_images() {
        use base64::Engine as _;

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
        let v1 = b"\x89PNG\r\n\x1a\nfirst".to_vec();
        let v2 = b"\x89PNG\r\n\x1a\nsecond".to_vec();
        let data_url = |bytes: &[u8]| {
            format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            )
        };

        std::fs::write(dir.join("pixel.png"), &v1).unwrap();
        std::fs::write(dir.join("note.md"), "note\n").unwrap();
        adapter.run(dir, &["add", "."], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "image"], &[]).unwrap();
        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("pixel.png"), &v2).unwrap();

        let worktree = adapter.get_worktree_file_content(dir, "pixel.png").unwrap();
        assert!(worktree.exists);
        assert!(worktree.binary);
        assert!(worktree.content.is_none());
        assert!(!worktree.image_too_large);
        let json = serde_json::to_value(&worktree).unwrap();
        assert_eq!(json["image"]["mimeType"], "image/png");
        assert_eq!(json["image"]["dataUrl"], data_url(&v2));
        assert_eq!(json["imageTooLarge"], false);
        let worktree_image = worktree.image.expect("worktree image preview");
        assert_eq!(worktree_image.mime_type, "image/png");
        assert_eq!(worktree_image.data_url, data_url(&v2));

        let committed = adapter
            .get_commit_file_content(dir, &head, "pixel.png")
            .unwrap();
        assert!(!committed.image_too_large);
        let committed_image = committed.image.expect("committed image preview");
        assert_eq!(committed_image.mime_type, "image/png");
        assert_eq!(committed_image.data_url, data_url(&v1));

        let plain = adapter.get_worktree_file_content(dir, "note.md").unwrap();
        assert!(plain.image.is_none());
        assert!(!plain.image_too_large);
    }

    #[test]
    fn file_content_preview_flags_oversized_images() {
        use std::io::Write as _;

        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let adapter = GitAdapter::new();
        let mut file = std::fs::File::create(dir.join("huge.png")).unwrap();
        file.write_all(b"\x89PNG\r\n\x1a\n").unwrap();
        file.set_len((MAX_IMAGE_PREVIEW_BYTES + 1) as u64).unwrap();
        drop(file);

        let preview = adapter.get_worktree_file_content(dir, "huge.png").unwrap();
        assert!(preview.exists);
        assert!(preview.binary);
        assert!(preview.image.is_none());
        assert!(preview.image_too_large);
    }

    #[test]
    fn get_commit_files_and_diff_returns_changed_files_for_commit() {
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
        std::fs::write(dir.join("hello.ts"), "export const a = 1;\n").unwrap();
        adapter.run(dir, &["add", "hello.ts"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "add hello"], &[])
            .unwrap();

        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        let files = adapter.get_commit_files(dir, &head).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "hello.ts");
        let diff = adapter.get_commit_diff(dir, &head, "hello.ts").unwrap();
        assert!(diff.contains("+export const a = 1;"));
    }

    #[test]
    fn get_commit_message_returns_subject_and_body_of_a_commit() {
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
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        // A multi-line message travels as one argv item, newlines included.
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter
            .run(
                dir,
                &["commit", "-m", "feat: add a\n\nLonger explanation."],
                &[],
            )
            .unwrap();
        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        assert_eq!(
            adapter.get_commit_message(dir, &head).unwrap(),
            "feat: add a\n\nLonger explanation."
        );
        // only a bare object id reaches git
        assert!(adapter.get_commit_message(dir, "--all").is_err());
    }

    #[test]
    fn get_stash_diff_shows_the_stashed_patch_or_an_empty_string() {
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
        std::fs::write(dir.join("a.txt"), "v1\n").unwrap();
        adapter.run(dir, &["add", "a.txt"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        // an empty stash list previews as an empty diff, not an error
        assert_eq!(adapter.get_stash_diff(dir, 0).unwrap(), "");

        std::fs::write(dir.join("a.txt"), "v2\n").unwrap();
        std::fs::write(dir.join("new.txt"), "untracked\n").unwrap();
        adapter
            .run(dir, &["stash", "push", "--include-untracked"], &[])
            .unwrap();

        let diff = adapter.get_stash_diff(dir, 0).unwrap();
        assert!(diff.contains("-v1"));
        assert!(diff.contains("+v2"));
        // --include-untracked brings the stashed untracked file along
        assert!(diff.contains("+untracked"));
    }

    #[test]
    fn init_repository_creates_a_main_branch_repo_and_is_idempotent() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("fresh repo");
        let adapter = GitAdapter::new();

        adapter.init_repository(&dir).unwrap();
        let status = adapter.status(&dir).unwrap();
        assert_eq!(status.branch.as_deref(), Some("main"));

        // running it again on an existing repository keeps everything
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(&dir, &["add", "a.txt"], &[]).unwrap();
        adapter.init_repository(&dir).unwrap();
        let status = adapter.status(&dir).unwrap();
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.files.len(), 1);
    }

    #[test]
    fn search_commits_finds_messages_authors_and_hash_prefixes() {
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
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "login flow"], &[])
            .unwrap();
        let login = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("b.txt"), "2\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "signup flow"], &[])
            .unwrap();
        adapter
            .run(dir, &["config", "user.name", "Other Dev"], &[])
            .unwrap();
        std::fs::write(dir.join("c.txt"), "3\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "unrelated"], &[])
            .unwrap();

        // message match, newest first
        let hits = adapter.search_commits(dir, "flow", 10, 0).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].message, "signup flow");
        assert_eq!(hits[1].message, "login flow");

        // author match
        let hits = adapter.search_commits(dir, "Other", 10, 0).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].message, "unrelated");

        // hash prefix resolves the exact commit
        let hits = adapter.search_commits(dir, &login[..8], 10, 0).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].hash, login);

        // paging: offset skips the newest
        let hits = adapter.search_commits(dir, "flow", 10, 1).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].message, "login flow");

        // empty query lists history like the graph does
        let hits = adapter.search_commits(dir, "", 2, 0).unwrap();
        assert_eq!(hits.len(), 2);
    }

    #[test]
    fn file_history_follows_one_path_and_blame_reports_authors() {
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
        std::fs::write(dir.join("a.txt"), "line one\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "first"], &[]).unwrap();
        let first = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        std::fs::write(dir.join("a.txt"), "line one\nline two\n").unwrap();
        std::fs::write(dir.join("b.txt"), "unrelated\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "second"], &[]).unwrap();
        let second = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        // history covers a.txt's two commits and nothing from b.txt
        let history = adapter.get_file_history(dir, "a.txt", 10).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].hash, second);
        assert_eq!(history[1].hash, first);
        assert!(adapter.get_file_history(dir, "../etc/passwd", 10).is_err());

        // blame at HEAD: both lines attributed, one commit each
        let blame = adapter.get_blame(dir, "a.txt", Some(&second)).unwrap();
        assert_eq!(blame.len(), 2);
        assert_eq!(blame[0].line_no, 1);
        assert_eq!(blame[0].commit_hash, first);
        assert_eq!(blame[0].content, "line one");
        assert_eq!(blame[1].line_no, 2);
        assert_eq!(blame[1].commit_hash, second);
        assert_eq!(blame[1].content, "line two");
        assert_eq!(blame[1].author, "JustGit Test");

        // worktree blame: the uncommitted edit carries the zero oid
        std::fs::write(dir.join("a.txt"), "line one\nline two\nline three\n").unwrap();
        let blame = adapter.get_blame(dir, "a.txt", None).unwrap();
        assert_eq!(blame.len(), 3);
        assert!(blame[2].commit_hash.starts_with("0000000"));
        assert_eq!(blame[2].content, "line three");
        assert!(blame[0].commit_hash == first);

        // oid validation still applies
        assert!(adapter.get_blame(dir, "a.txt", Some("--all")).is_err());
    }

    #[test]
    fn reflog_lists_movements_newest_first() {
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
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "first"], &[]).unwrap();
        let first = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();
        adapter
            .run(dir, &["reset", "--hard", "HEAD~0"], &[])
            .unwrap();
        std::fs::write(dir.join("a.txt"), "2\n").unwrap();
        adapter.run(dir, &["commit", "-am", "second"], &[]).unwrap();
        let second = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        let log = adapter.get_reflog(dir, 10).unwrap();
        assert!(log.len() >= 2);
        // newest first, and it mentions the branch tip
        assert_eq!(log[0].oid, second);
        assert_eq!(log[0].selector, "HEAD@{0}");
        assert!(log.iter().any(|e| e.oid == first));
    }

    #[test]
    fn compare_refs_lists_one_side_commits_and_changed_files() {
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
        std::fs::write(dir.join("base.txt"), "base\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();

        adapter.run(dir, &["switch", "-c", "feat"], &[]).unwrap();
        std::fs::write(dir.join("feat.txt"), "f\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "feat work"], &[])
            .unwrap();
        adapter.run(dir, &["switch", "main"], &[]).unwrap();
        std::fs::write(dir.join("main.txt"), "m\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter
            .run(dir, &["commit", "-m", "main work"], &[])
            .unwrap();

        // main...feat: exactly the feat-side commit and its file
        let cmp = adapter.compare_refs(dir, "main", "feat").unwrap();
        assert_eq!(cmp.commits.len(), 1);
        assert_eq!(cmp.commits[0].message, "feat work");
        assert_eq!(
            cmp.files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            vec!["feat.txt"]
        );

        // the empty direction flips cleanly
        let cmp = adapter.compare_refs(dir, "feat", "main").unwrap();
        assert_eq!(cmp.commits.len(), 1);
        assert_eq!(cmp.commits[0].message, "main work");
        assert_eq!(
            cmp.files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            vec!["main.txt"]
        );

        // the per-file diff matches the compare list
        let diff = adapter
            .run(dir, &["diff", "main...feat", "--", "feat.txt"], &[])
            .unwrap();
        assert!(diff.stdout.contains("+f"));
    }

    #[test]
    fn list_tags_distinguishes_lightweight_and_annotated() {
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
        std::fs::write(dir.join("a.txt"), "1\n").unwrap();
        adapter.run(dir, &["add", "-A"], &[]).unwrap();
        adapter.run(dir, &["commit", "-m", "init"], &[]).unwrap();
        let head = adapter
            .run(dir, &["rev-parse", "HEAD"], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string();

        adapter.run(dir, &["tag", "light"], &[]).unwrap();
        adapter
            .run(dir, &["tag", "-a", "heavy", "-m", "release"], &[])
            .unwrap();

        let tags = adapter.list_tags(dir).unwrap();
        assert_eq!(tags.len(), 2);
        let light = tags.iter().find(|t| t.name == "light").unwrap();
        let heavy = tags.iter().find(|t| t.name == "heavy").unwrap();
        assert!(!light.annotated);
        assert_eq!(light.oid, head);
        assert_eq!(light.target_oid, head);
        assert!(heavy.annotated);
        // the annotated tag's oid is a tag object; the target is the commit
        assert_ne!(heavy.oid, head);
        assert_eq!(heavy.target_oid, head);
    }
}
