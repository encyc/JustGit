//! Cherry-pick 领域规则：选择器、模拟引擎与执行器共用的部分。
//!
//! 这里回答三件事：选中的提交是什么（完整 OID、父提交、提交信息）、
//! Merge Commit 的 Mainline Parent 如何决定合并基点、目标分支是否已经包含
//! 某个提交。执行状态机在 `exec::executor`，逐提交推演在 `sim::engine`。

use crate::git::{GitAdapter, GitError};
use crate::ops::ensure_oid;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// The picker lists this many commits of a source branch (its first-parent line).
pub const PICKER_LIST_LIMIT: usize = 300;
/// How far back into the target's history the picker looks for an equivalent patch.
const EQUIVALENT_WINDOW: usize = 200;

const LIST_FORMAT: &str = "--format=%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%aI%x1e";
const PICK_FORMAT: &str = "--format=%H%x1f%P%x1f%s%x1f%B%x1e";

/// A selected commit, resolved to a full object id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PickedCommit {
    pub oid: String,
    pub parents: Vec<String>,
    pub subject: String,
    pub message: String,
}

impl PickedCommit {
    pub fn is_merge(&self) -> bool {
        self.parents.len() > 1
    }
}

#[derive(Debug)]
pub enum ResolveError {
    Invalid(String),
    Missing(String),
    Git(GitError),
}

impl From<GitError> for ResolveError {
    fn from(e: GitError) -> Self {
        Self::Git(e)
    }
}

/// Resolve the picker's commit ids to full objects, in the order given, without
/// repeats. Parents and messages come from one `git log`.
pub fn resolve_commits(
    adapter: &GitAdapter,
    cwd: &Path,
    commits: &[String],
    envs: &[(&str, &str)],
) -> Result<Vec<PickedCommit>, ResolveError> {
    let mut oids = Vec::new();
    for commit in commits {
        if ensure_oid(commit).is_err() {
            return Err(ResolveError::Invalid(commit.clone()));
        }
        let out = adapter.run_allow_exit(
            cwd,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                "--end-of-options",
                &format!("{commit}^{{commit}}"),
            ],
            envs,
        )?;
        if out.code != 0 {
            return Err(ResolveError::Missing(commit.clone()));
        }
        let oid = out.stdout.trim().to_string();
        if !oids.contains(&oid) {
            oids.push(oid);
        }
    }
    if oids.is_empty() {
        return Ok(Vec::new());
    }

    let mut args: Vec<&str> = vec!["log", "--no-walk=unsorted", PICK_FORMAT];
    args.extend(oids.iter().map(String::as_str));
    let out = adapter.run(cwd, &args, envs)?;
    Ok(parse_picked(&out.stdout))
}

fn parse_picked(stdout: &str) -> Vec<PickedCommit> {
    stdout
        .split('\x1e')
        .filter_map(|record| {
            let fields: Vec<&str> = record.trim().splitn(4, '\x1f').collect();
            if fields.len() < 4 || fields[0].is_empty() {
                return None;
            }
            Some(PickedCommit {
                oid: fields[0].to_string(),
                parents: fields[1]
                    .split_whitespace()
                    .map(ToString::to_string)
                    .collect(),
                subject: fields[2].to_string(),
                message: fields[3].trim_end().to_string(),
            })
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MainlineError {
    Missing,
    OutOfRange { n: u32, count: usize },
}

/// The commit a pick is taken relative to: a merge needs its `n`-th parent
/// (1-based) spelled out, an ordinary commit uses its only parent, and a root
/// commit has none.
pub fn mainline_base(
    picked: &PickedCommit,
    mainline_parent: Option<u32>,
) -> Result<Option<String>, MainlineError> {
    if !picked.is_merge() {
        return Ok(picked.parents.first().cloned());
    }
    match mainline_parent {
        Some(n) if n >= 1 && (n as usize) <= picked.parents.len() => {
            Ok(Some(picked.parents[n as usize - 1].clone()))
        }
        Some(n) => Err(MainlineError::OutOfRange {
            n,
            count: picked.parents.len(),
        }),
        None => Err(MainlineError::Missing),
    }
}

/// A pick is predicted with `git merge-tree --merge-base`, which arrived in
/// Git 2.40. Older Git can still apply one; it just cannot look ahead.
pub fn supports_merge_base(version: (u32, u32, u32)) -> bool {
    version >= (2, 40, 0)
}

/// Commits on `newer`'s first-parent line that come strictly after `older`.
/// `None` when `older` is not on that line (the two are unrelated or joined
/// through a side parent), where "between" has no single meaning.
pub fn first_parent_gap(
    adapter: &GitAdapter,
    cwd: &Path,
    older: &str,
    newer: &str,
    envs: &[(&str, &str)],
) -> Result<Option<usize>, GitError> {
    if older == newer {
        return Ok(Some(0));
    }
    let is_ancestor =
        adapter.run_allow_exit(cwd, &["merge-base", "--is-ancestor", older, newer], envs)?;
    if is_ancestor.code != 0 {
        return Ok(None);
    }
    let depth_older = first_parent_depth(adapter, cwd, older, envs)?;
    let depth_newer = first_parent_depth(adapter, cwd, newer, envs)?;
    let apart = first_parent_depth(adapter, cwd, &format!("{older}..{newer}"), envs)?;
    // `older` sits on the line exactly when the two depths differ by the
    // number of line commits that are not reachable from it.
    Ok(
        if depth_newer >= depth_older && depth_newer - depth_older == apart {
            Some(apart.saturating_sub(1))
        } else {
            None
        },
    )
}

/// `git rev-list --first-parent --count <rev>`: how far down its line `rev` is.
fn first_parent_depth(
    adapter: &GitAdapter,
    cwd: &Path,
    rev: &str,
    envs: &[(&str, &str)],
) -> Result<usize, GitError> {
    let out = adapter.run(cwd, &["rev-list", "--first-parent", "--count", rev], envs)?;
    Ok(out.stdout.trim().parse().unwrap_or(0))
}

/// What the picker should list: a branch's own line, or commits the user
/// pointed at in the graph.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "mode",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CherryPickSource {
    Branch { reference: String },
    Commits { hashes: Vec<String> },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CherryPickInclusion {
    /// An ancestor of the target: the same commit is already there.
    AlreadyIncluded,
    NotIncluded,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickParent {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    /// `git name-rev` against local branches (`main~3`), empty when unnamed.
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickCommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<CherryPickParent>,
    pub subject: String,
    pub author: String,
    pub date: String,
    pub inclusion: CherryPickInclusion,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickAnalysis {
    /// Display order: newest first, as the picker lists them.
    pub commits: Vec<CherryPickCommitInfo>,
    /// Full ids in the order they must be applied: ancestors before
    /// descendants, i.e. oldest first on a linear history.
    pub apply_order: Vec<String>,
}

fn resolve_ref(
    adapter: &GitAdapter,
    repo_path: &Path,
    reference: &str,
) -> Result<String, GitError> {
    let out = adapter.run_allow_exit(
        repo_path,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
        &[],
    )?;
    if out.code != 0 {
        return Err(GitError::ParseError(format!(
            "unknown revision: {reference}"
        )));
    }
    Ok(out.stdout.trim().to_string())
}

struct ListedCommit {
    hash: String,
    short_hash: String,
    parents: Vec<String>,
    subject: String,
    author: String,
    date: String,
}

fn parse_listed(stdout: &str) -> Vec<ListedCommit> {
    stdout
        .split('\x1e')
        .filter_map(|record| {
            let fields: Vec<&str> = record.trim().splitn(6, '\x1f').collect();
            if fields.len() < 6 || fields[0].is_empty() {
                return None;
            }
            Some(ListedCommit {
                hash: fields[0].to_string(),
                short_hash: fields[1].to_string(),
                parents: fields[2]
                    .split_whitespace()
                    .map(ToString::to_string)
                    .collect(),
                subject: fields[3].to_string(),
                author: fields[4].to_string(),
                date: fields[5].trim_end().to_string(),
            })
        })
        .collect()
}

/// List what can be picked from `source` and say which of it the target
/// already contains by hash. Patch-level equivalence is a separate, slower
/// pass (`find_equivalents`) so the list can show first.
pub fn analyze(
    adapter: &GitAdapter,
    repo_path: &Path,
    source: &CherryPickSource,
    target_branch: &str,
) -> Result<CherryPickAnalysis, GitError> {
    let target = resolve_ref(adapter, repo_path, target_branch)?;

    let (listed, not_included) = match source {
        CherryPickSource::Branch { reference } => {
            resolve_ref(adapter, repo_path, reference)?;
            let out = adapter.run(
                repo_path,
                &[
                    "log",
                    "--first-parent",
                    &format!("--max-count={PICKER_LIST_LIMIT}"),
                    LIST_FORMAT,
                    reference,
                ],
                &[],
            )?;
            // A first-parent line is one chain and "not in the target" is
            // closed under descendants, so the missing part is a prefix: count
            // it once instead of asking `merge-base` for every commit.
            let count = adapter.run(
                repo_path,
                &[
                    "rev-list",
                    "--first-parent",
                    "--count",
                    &format!("--max-count={PICKER_LIST_LIMIT}"),
                    &format!("{target}..{reference}"),
                ],
                &[],
            )?;
            (
                parse_listed(&out.stdout),
                count.stdout.trim().parse().unwrap_or(0),
            )
        }
        CherryPickSource::Commits { hashes } => {
            let mut args: Vec<&str> = vec!["log", "--no-walk=unsorted", LIST_FORMAT];
            for hash in hashes {
                ensure_oid(hash)?;
                args.push(hash);
            }
            let out = adapter.run_allow_exit(repo_path, &args, &[])?;
            if out.code != 0 {
                return Err(GitError::ParseError(
                    "unknown commit in selection".to_string(),
                ));
            }
            (parse_listed(&out.stdout), 0)
        }
    };

    let mut parents = BTreeMap::new();
    let mut commits = Vec::with_capacity(listed.len());
    for (index, commit) in listed.into_iter().enumerate() {
        let inclusion = match source {
            CherryPickSource::Branch { .. } => {
                if index < not_included {
                    CherryPickInclusion::NotIncluded
                } else {
                    CherryPickInclusion::AlreadyIncluded
                }
            }
            CherryPickSource::Commits { .. } => {
                let is_ancestor = adapter.run_allow_exit(
                    repo_path,
                    &["merge-base", "--is-ancestor", &commit.hash, &target],
                    &[],
                )?;
                if is_ancestor.code == 0 {
                    CherryPickInclusion::AlreadyIncluded
                } else {
                    CherryPickInclusion::NotIncluded
                }
            }
        };
        for parent in &commit.parents {
            parents.entry(parent.clone()).or_insert_with(|| None);
        }
        commits.push(CherryPickCommitInfo {
            hash: commit.hash,
            short_hash: commit.short_hash,
            parents: commit
                .parents
                .iter()
                .map(|p| CherryPickParent {
                    hash: p.clone(),
                    short_hash: String::new(),
                    subject: String::new(),
                    name: String::new(),
                })
                .collect(),
            subject: commit.subject,
            author: commit.author,
            date: commit.date,
            inclusion,
        });
    }

    let apply_order = match source {
        CherryPickSource::Branch { .. } => listed_order(&commits),
        CherryPickSource::Commits { .. } => topo_order(
            adapter,
            repo_path,
            &commits.iter().map(|c| c.hash.clone()).collect::<Vec<_>>(),
        )?,
    };

    describe_parents(adapter, repo_path, &mut parents)?;
    for commit in &mut commits {
        for parent in &mut commit.parents {
            if let Some(described) = parents.get(&parent.hash).and_then(Option::as_ref) {
                *parent = described.clone();
            }
        }
    }
    Ok(CherryPickAnalysis {
        commits,
        apply_order,
    })
}

/// A first-parent line is already in dependency order once reversed.
fn listed_order(commits: &[CherryPickCommitInfo]) -> Vec<String> {
    commits.iter().rev().map(|c| c.hash.clone()).collect()
}

/// Ancestor-first order of `hashes`, computed by git over the whole reachable
/// graph and then narrowed to the given commits.
fn topo_order(
    adapter: &GitAdapter,
    repo_path: &Path,
    hashes: &[String],
) -> Result<Vec<String>, GitError> {
    if hashes.len() < 2 {
        return Ok(hashes.to_vec());
    }
    let selected: BTreeSet<&str> = hashes.iter().map(String::as_str).collect();
    let mut args = vec!["rev-list", "--topo-order", "--reverse"];
    args.extend(hashes.iter().map(String::as_str));
    let out = adapter.run(repo_path, &args, &[])?;
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut ordered: Vec<String> = out
        .stdout
        .lines()
        .map(str::trim)
        .filter(|line| selected.contains(line) && seen.insert((*line).to_string()))
        .map(ToString::to_string)
        .collect();
    for hash in hashes {
        if !seen.contains(hash.as_str()) {
            ordered.push(hash.clone());
        }
    }
    Ok(ordered)
}

/// Fill in short hashes, subjects and branch-relative names of `hashes`.
fn describe_parents(
    adapter: &GitAdapter,
    repo_path: &Path,
    parents: &mut BTreeMap<String, Option<CherryPickParent>>,
) -> Result<(), GitError> {
    if parents.is_empty() {
        return Ok(());
    }
    let mut log_args: Vec<&str> = vec!["log", "--no-walk=unsorted", "--format=%H%x1f%h%x1f%s%x1e"];
    let mut name_args: Vec<&str> = vec!["name-rev", "--name-only", "--refs=refs/heads/*"];
    for hash in parents.keys() {
        log_args.push(hash);
        name_args.push(hash);
    }
    let described = adapter.run(repo_path, &log_args, &[])?;
    let names = adapter.run(repo_path, &name_args, &[])?;
    let name_of: BTreeMap<&str, &str> = parents
        .keys()
        .map(String::as_str)
        .zip(names.stdout.lines().map(str::trim))
        .collect();

    let mut described_commits = Vec::new();
    for record in described.stdout.split('\x1e') {
        let fields: Vec<&str> = record.trim().splitn(3, '\x1f').collect();
        if fields.len() < 3 {
            continue;
        }
        let name = match name_of.get(fields[0]).copied() {
            Some("undefined") | None => "",
            Some(name) => name,
        };
        described_commits.push(CherryPickParent {
            hash: fields[0].to_string(),
            short_hash: fields[1].to_string(),
            subject: fields[2].trim_end().to_string(),
            name: name.to_string(),
        });
    }
    for parent in described_commits {
        if let Some(slot) = parents.get_mut(&parent.hash) {
            *slot = Some(parent);
        }
    }
    Ok(())
}

/// The subset of `hashes` whose patch also appears in the target's recent
/// history. Equivalence says "the same change probably landed already"; it is
/// a hint, not proof, and costs a diff per commit, hence the bounded window.
pub fn find_equivalents(
    adapter: &GitAdapter,
    repo_path: &Path,
    target_branch: &str,
    hashes: &[String],
) -> Result<Vec<String>, GitError> {
    if hashes.is_empty() {
        return Ok(Vec::new());
    }
    let target = resolve_ref(adapter, repo_path, target_branch)?;
    let upstream = patch_ids(
        adapter,
        repo_path,
        &[
            "log",
            "--no-merges",
            &format!("--max-count={EQUIVALENT_WINDOW}"),
            "--format=commit %H",
            "-p",
            "--no-color",
            &target,
        ],
    )?;
    let mut args = vec![
        "log",
        "--no-walk=unsorted",
        "--format=commit %H",
        "-p",
        "--no-color",
    ];
    for hash in hashes {
        ensure_oid(hash)?;
        args.push(hash);
    }
    let landed: BTreeSet<&str> = upstream.values().map(String::as_str).collect();
    let candidates = patch_ids(adapter, repo_path, &args)?;
    Ok(candidates
        .into_iter()
        .filter(|(_, patch)| landed.contains(patch.as_str()))
        .map(|(hash, _)| hash)
        .collect())
}

/// `git <log args> | git patch-id --stable`, as commit → patch id.
fn patch_ids(
    adapter: &GitAdapter,
    repo_path: &Path,
    log_args: &[&str],
) -> Result<BTreeMap<String, String>, GitError> {
    let out = adapter.pipe(repo_path, log_args, &["patch-id", "--stable"], &[])?;
    if out.code != 0 {
        return Err(GitError::CommandFailed {
            code: out.code,
            stderr: out.stderr,
            stdout: out.stdout,
        });
    }
    let mut ids = BTreeMap::new();
    for line in out.stdout.lines() {
        let mut fields = line.split_whitespace();
        if let (Some(patch), Some(hash)) = (fields.next(), fields.next()) {
            ids.insert(hash.to_string(), patch.to_string());
        }
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::GitAdapter;
    use tempfile::TempDir;

    fn setup() -> (TempDir, std::path::PathBuf) {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("repo");
        std::fs::create_dir_all(&dir).unwrap();
        let adapter = GitAdapter::new();
        adapter.run(&dir, &["init", "-b", "main"], &[]).unwrap();
        for (key, value) in [
            ("user.email", "t@justgit.dev"),
            ("user.name", "JustGit Test"),
        ] {
            adapter.run(&dir, &["config", key, value], &[]).unwrap();
        }
        std::fs::write(dir.join("a.txt"), "a\n").unwrap();
        std::fs::write(dir.join("c.txt"), "c\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-qm", "init"], &[]).unwrap();
        // feat: f1 edits a, f2 adds b, f3 edits a again, f4 is empty
        adapter.run(&dir, &["switch", "-qc", "feat"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-f1\n").unwrap();
        adapter.run(&dir, &["commit", "-qam", "f1 a"], &[]).unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        adapter.run(&dir, &["add", "-A"], &[]).unwrap();
        adapter.run(&dir, &["commit", "-qm", "f2 b"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-f1-f3\n").unwrap();
        adapter.run(&dir, &["commit", "-qam", "f3 a"], &[]).unwrap();
        adapter
            .run(
                &dir,
                &["commit", "-q", "--allow-empty", "-m", "f4 empty"],
                &[],
            )
            .unwrap();
        // main: an unrelated commit, then a merge of a side branch
        adapter.run(&dir, &["switch", "-q", "main"], &[]).unwrap();
        std::fs::write(dir.join("c.txt"), "c-main\n").unwrap();
        adapter
            .run(&dir, &["commit", "-qam", "main diverge"], &[])
            .unwrap();
        adapter.run(&dir, &["switch", "-qc", "side"], &[]).unwrap();
        std::fs::write(dir.join("c.txt"), "c-side\n").unwrap();
        adapter
            .run(&dir, &["commit", "-qam", "side c"], &[])
            .unwrap();
        adapter.run(&dir, &["switch", "-q", "main"], &[]).unwrap();
        adapter
            .run(
                &dir,
                &["merge", "-q", "--no-ff", "-m", "merge side", "side"],
                &[],
            )
            .unwrap();
        (tmp, dir)
    }

    fn rev(dir: &Path, spec: &str) -> String {
        GitAdapter::new()
            .run(dir, &["rev-parse", spec], &[])
            .unwrap()
            .stdout
            .trim()
            .to_string()
    }

    #[test]
    fn merge_base_prediction_needs_git_2_40() {
        assert!(!supports_merge_base((2, 38, 3)));
        assert!(!supports_merge_base((2, 39, 0)));
        assert!(supports_merge_base((2, 40, 0)));
        assert!(supports_merge_base((2, 54, 0)));
    }

    #[test]
    fn resolve_commits_keeps_order_drops_repeats_and_reads_parents_and_messages() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        let f2 = rev(&dir, "feat~2");
        let f1 = rev(&dir, "feat~3");
        let short = f1.chars().take(7).collect::<String>();

        let picked =
            resolve_commits(&adapter, &dir, &[f2.clone(), f1.clone(), short], &[]).unwrap();
        assert_eq!(
            picked
                .iter()
                .map(|p| p.subject.as_str())
                .collect::<Vec<_>>(),
            vec!["f2 b", "f1 a"]
        );
        assert_eq!(picked[1].oid, f1);
        assert_eq!(picked[0].parents.len(), 1);
        assert!(picked[0].message.starts_with("f2 b"));

        assert!(matches!(
            resolve_commits(&adapter, &dir, &["--abort".to_string()], &[]),
            Err(ResolveError::Invalid(_))
        ));
        assert!(matches!(
            resolve_commits(&adapter, &dir, &["deadbeef".to_string()], &[]),
            Err(ResolveError::Missing(_))
        ));
    }

    #[test]
    fn mainline_base_uses_the_named_parent_for_merges_and_requires_one() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        let merge = rev(&dir, "main");
        let [picked] = resolve_commits(&adapter, &dir, &[merge], &[])
            .unwrap()
            .try_into()
            .unwrap();
        assert!(picked.is_merge());
        assert_eq!(mainline_base(&picked, None), Err(MainlineError::Missing));
        assert_eq!(
            mainline_base(&picked, Some(3)),
            Err(MainlineError::OutOfRange { n: 3, count: 2 })
        );
        assert_eq!(
            mainline_base(&picked, Some(2)).unwrap(),
            picked.parents.last().cloned()
        );

        let [plain] = resolve_commits(&adapter, &dir, &[rev(&dir, "feat~3")], &[])
            .unwrap()
            .try_into()
            .unwrap();
        assert_eq!(
            mainline_base(&plain, None).unwrap(),
            plain.parents.first().cloned()
        );
    }

    #[test]
    fn first_parent_gap_counts_the_commits_skipped_between_two_picks() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        let f1 = rev(&dir, "feat~3");
        let f4 = rev(&dir, "feat");
        assert_eq!(
            first_parent_gap(&adapter, &dir, &f1, &f4, &[]).unwrap(),
            Some(2)
        );
        assert_eq!(
            first_parent_gap(&adapter, &dir, &f1, &f1, &[]).unwrap(),
            Some(0)
        );
        // main's tip is a merge; feat's commits only reach it through the side parent
        assert_eq!(
            first_parent_gap(
                &adapter,
                &dir,
                &rev(&dir, "feat~2"),
                &rev(&dir, "side"),
                &[]
            )
            .unwrap(),
            None
        );
    }

    #[test]
    fn analyze_lists_a_branch_line_and_marks_what_the_target_contains() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        let listed = analyze(
            &adapter,
            &dir,
            &CherryPickSource::Branch {
                reference: "main".into(),
            },
            "side",
        )
        .unwrap();
        let subjects: Vec<&str> = listed.commits.iter().map(|c| c.subject.as_str()).collect();
        // first-parent line only: the side commit rides on a second parent
        assert_eq!(subjects, vec!["merge side", "main diverge", "init"]);
        // side branched off main after "main diverge", so main only adds the merge
        assert_eq!(
            listed.commits[0].inclusion,
            CherryPickInclusion::NotIncluded
        );
        assert_eq!(
            listed.commits[1].inclusion,
            CherryPickInclusion::AlreadyIncluded
        );
        assert_eq!(
            listed.commits[2].inclusion,
            CherryPickInclusion::AlreadyIncluded
        );

        let merge = &listed.commits[0];
        assert_eq!(merge.parents.len(), 2);
        assert_eq!(merge.parents[1].name, "side");
        assert_eq!(merge.parents[1].subject, "side c");
        assert_eq!(merge.parents[0].subject, "main diverge");

        // reversed first-parent line: oldest first
        assert_eq!(
            listed.apply_order,
            vec![
                listed.commits[2].hash.clone(),
                listed.commits[1].hash.clone(),
                listed.commits[0].hash.clone(),
            ]
        );

        // picking onto main itself: everything of main's line is already in
        let onto_self = analyze(
            &adapter,
            &dir,
            &CherryPickSource::Branch {
                reference: "main".into(),
            },
            "main",
        )
        .unwrap();
        assert!(onto_self
            .commits
            .iter()
            .all(|c| c.inclusion == CherryPickInclusion::AlreadyIncluded));
    }

    #[test]
    fn analyze_explicit_commits_keeps_the_given_order_and_checks_ancestry() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        let f1 = rev(&dir, "feat~3");
        let merge = rev(&dir, "main");
        let listed = analyze(
            &adapter,
            &dir,
            &CherryPickSource::Commits {
                hashes: vec![f1.clone(), merge.clone()],
            },
            "main",
        )
        .unwrap();
        assert_eq!(listed.commits.len(), 2);
        assert_eq!(listed.commits[0].hash, f1);
        assert_eq!(
            listed.commits[0].inclusion,
            CherryPickInclusion::NotIncluded
        );
        assert_eq!(listed.commits[1].hash, merge);
        assert_eq!(
            listed.commits[1].inclusion,
            CherryPickInclusion::AlreadyIncluded
        );

        // a graph selection comes in newest-first; apply order is ancestors first
        let f4 = rev(&dir, "feat");
        let f2 = rev(&dir, "feat~2");
        let ordered = analyze(
            &adapter,
            &dir,
            &CherryPickSource::Commits {
                hashes: vec![f4.clone(), f1.clone(), f2.clone()],
            },
            "main",
        )
        .unwrap();
        assert_eq!(
            ordered.apply_order,
            vec![f1.clone(), f2.clone(), f4.clone()]
        );
        assert_eq!(ordered.commits[0].hash, f4);

        assert!(analyze(
            &adapter,
            &dir,
            &CherryPickSource::Branch {
                reference: "nope".into(),
            },
            "main",
        )
        .is_err());
    }

    #[test]
    fn find_equivalents_matches_a_relanded_patch_by_patch_id() {
        let (_tmp, dir) = setup();
        let adapter = GitAdapter::new();
        // main gets f1's change through a different commit
        adapter.run(&dir, &["switch", "-q", "main"], &[]).unwrap();
        std::fs::write(dir.join("a.txt"), "a-f1\n").unwrap();
        adapter
            .run(&dir, &["commit", "-qam", "same change, other commit"], &[])
            .unwrap();
        let f1 = rev(&dir, "feat~3");
        let f2 = rev(&dir, "feat~2");
        let f4 = rev(&dir, "feat");

        assert_eq!(
            find_equivalents(&adapter, &dir, "main", &[f1.clone(), f2.clone(), f4]).unwrap(),
            vec![f1]
        );
        assert!(find_equivalents(&adapter, &dir, "main", &[])
            .unwrap()
            .is_empty());
    }
}
