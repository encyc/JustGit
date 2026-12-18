import { invoke } from "@tauri-apps/api/core";
import type {
  CherryPickAnalysis,
  CherryPickSource,
  CommandLogEntry,
  BlameLine,
  CommitFileEntry,
  CommitNode,
  CompareResult,
  ConfigEntry,
  ConflictFileSummary,
  RemoteUrlEntry,
  ReflogEntry,
  TagEntry,
  ConflictResolution,
  ConflictStages,
  FileContentPreview,
  GitOperation,
  GitVersion,
  OperationExplanation,
  PlanOutcome,
  RepoFingerprint,
  RepoSnapshot,
  SelectedDiffFile,
  Settings,
  SimulationResult,
  WorktreeStatus,
} from "../types/git";

// ---- app shell -------------------------------------------------------------

export const pickRepositoryFolder = (title?: string | null): Promise<string | null> =>
  invoke("pick_repository_folder", { title: title ?? null });

export const checkGitVersion = (): Promise<GitVersion> =>
  invoke("check_git_version");

export const getSettings = (): Promise<Settings> => invoke("get_settings");

export const saveSettings = (settings: Settings): Promise<void> =>
  invoke("save_settings", { settings });

export const getSettingsPath = (): Promise<string> =>
  invoke("get_settings_path");

export const openRepository = (repoPath: string): Promise<RepoSnapshot> =>
  invoke("open_repository", { repoPath });

/** `git init -b main` in `repoPath`, then open it like any repository. */
export const initRepository = (repoPath: string): Promise<RepoSnapshot> =>
  invoke("init_repository", { repoPath });

export const getRepoSnapshot = (
  repoPath: string,
  activeWorktree?: string | null
): Promise<RepoSnapshot> =>
  invoke("get_repo_snapshot", { repoPath, activeWorktree: activeWorktree ?? null });

/** Status only: used when a watcher event shows only worktree files changed. */
export const getWorktreeStatus = (
  worktreePath: string
): Promise<WorktreeStatus> =>
  invoke("get_worktree_status", { worktreePath });

// ---- reading one file, wherever it lives in history ------------------------

export interface DiffOptions {
  /** wip targets only: show the staged side of the index instead of the worktree. */
  staged?: boolean;
  /** show whole-file context instead of three lines around each hunk. */
  fullContext?: boolean;
}

/**
 * The diff for `target`. `root` is the worktree path for `wip` targets and the
 * repository path for `commit` targets — callers get it from the workspace
 * intent module rather than deciding per view.
 */
export function fetchDiff(
  target: SelectedDiffFile,
  root: string,
  options: DiffOptions = {}
): Promise<string> {
  if (target.source === "wip") {
    return invoke("get_file_diff", {
      worktreePath: root,
      filePath: target.path,
      staged: options.staged ?? false,
      ...(options.fullContext ? { fullContext: true } : {}),
    });
  }
  if (target.source === "commitToWip") {
    return invoke("get_commit_to_worktree_diff", {
      worktreePath: root,
      commitHash: target.hash,
      filePath: target.path,
      ...(options.fullContext ? { fullContext: true } : {}),
    });
  }
  return invoke("get_commit_diff", {
    repoPath: root,
    commitHash: target.hash,
    filePath: target.path,
    ...(options.fullContext ? { fullContext: true } : {}),
  });
}

/** The full contents of `target`, rendered by the preview pane. */
export function fetchFileContent(
  target: SelectedDiffFile,
  root: string
): Promise<FileContentPreview> {
  return target.source === "wip" || target.source === "commitToWip"
    ? invoke("get_worktree_file_content", {
        worktreePath: root,
        filePath: target.path,
      })
    : invoke("get_commit_file_content", {
        repoPath: root,
        commitHash: target.hash,
        filePath: target.path,
      });
}

export const restoreFileFromCommit = (
  worktreePath: string,
  commitHash: string,
  filePath: string
): Promise<void> =>
  invoke("restore_file_from_commit", { worktreePath, commitHash, filePath });

export const revertFileInCommit = (
  worktreePath: string,
  commitHash: string,
  filePath: string
): Promise<void> =>
  invoke("revert_file_in_commit", { worktreePath, commitHash, filePath });

export const revealInFinder = (path: string): Promise<void> =>
  invoke("reveal_in_finder", { path });

export const fetchCommitFiles = (
  repoPath: string,
  commitHash: string
): Promise<CommitFileEntry[]> =>
  invoke("get_commit_files", { repoPath, commitHash });

/** Local tags, lightweight and annotated. */
export const listTags = (repoPath: string): Promise<TagEntry[]> =>
  invoke("list_tags", { repoPath });

/** Per-commit history of one file, rename-aware. */
export const fetchFileHistory = (
  repoPath: string,
  filePath: string,
  limit = 100
): Promise<CommitNode[]> =>
  invoke("get_file_history", { repoPath, filePath, limit });

/** Line authorship: the worktree version, or a commit's version. */
export const fetchBlame = (
  repoPath: string,
  filePath: string,
  commitHash?: string | null
): Promise<BlameLine[]> =>
  invoke("get_blame", {
    repoPath,
    filePath,
    commitHash: commitHash ?? null,
  });

/** The branch's movement history, newest first. */
export const fetchReflog = (
  repoPath: string,
  limit = 200
): Promise<ReflogEntry[]> => invoke("get_reflog", { repoPath, limit });

/** The commits and files separating two refs (`base...head`). */
export const compareRefs = (
  repoPath: string,
  base: string,
  head: string
): Promise<CompareResult> =>
  invoke("compare_refs", { repoPath, base, head });

/** One file's diff across a ref range (`base...head`). */
export const fetchCompareFileDiff = (
  repoPath: string,
  base: string,
  head: string,
  filePath: string,
  fullContext = false
): Promise<string> =>
  invoke("get_compare_file_diff", {
    repoPath,
    base,
    head,
    filePath,
    fullContext,
  });

/** History-wide commit search: message, author and hash-prefix matches. */
export const searchCommits = (
  repoPath: string,
  query: string,
  limit = 50,
  offset = 0
): Promise<CommitNode[]> =>
  invoke("search_commits", { repoPath, query, limit, offset });

/** `git clone <url>` into `parentDir`; resolves to the cloned repository path. */
export const cloneRepository = (
  url: string,
  parentDir: string
): Promise<RepoSnapshot> => invoke("clone_repository", { url, parentDir });

/** Subject and body of one commit; the amend form starts from it. */
export const fetchCommitMessage = (
  repoPath: string,
  commitHash: string
): Promise<string> => invoke("get_commit_message", { repoPath, commitHash });

/** The patch one stash carries, untracked files included. */
export const fetchStashDiff = (
  repoPath: string,
  index: number
): Promise<string> => invoke("get_stash_diff", { repoPath, index });

/** The repository's local config (`git config --local`), key/value rows. */
export const fetchLocalConfig = (
  repoPath: string
): Promise<ConfigEntry[]> => invoke("get_local_config", { repoPath });

/** Export commits as mail-formatted patch files into `dir`. */
export const exportPatch = (
  repoPath: string,
  hashes: string[],
  dir: string
): Promise<string[]> => invoke("export_patch", { repoPath, hashes, dir });

/** Pick patch files in the native dialog (empty when cancelled). */
export const pickPatchFiles = (): Promise<string[]> =>
  invoke("pick_patch_files");

/** The non-merge commits `upstream..head`, oldest first. */
export const fetchRebaseSteps = (
  repoPath: string,
  upstream: string,
  head: string
): Promise<CommitNode[]> =>
  invoke("get_rebase_steps", { repoPath, upstream, head });

/** Each remote's fetch URL, for the remote management dialog. */
export const fetchRemoteUrls = (
  repoPath: string
): Promise<RemoteUrlEntry[]> => invoke("get_remote_urls", { repoPath });

/** Recent distinct commit messages, for reuse in the commit box. */
export const fetchRecentCommitMessages = (
  repoPath: string,
  limit = 10
): Promise<string[]> =>
  invoke("get_recent_commit_messages", { repoPath, limit });

/** Append one ignore pattern to `.gitignore`, or to `.git/info/exclude`. */
export const addIgnoreEntry = (
  repoPath: string,
  pattern: string,
  localOnly: boolean
): Promise<string> =>
  invoke("add_ignore_entry", { repoPath, pattern, localOnly });

// ---- plan: explain, simulate, apply, recover -------------------------------

export const explainGitOperation = (op: GitOperation): Promise<OperationExplanation> =>
  invoke("explain_git_operation", { op });

export const simulatePlan = (
  repoPath: string,
  ops: GitOperation[]
): Promise<SimulationResult> => invoke("simulate_plan", { repoPath, ops });

export const applyPlan = (
  repoPath: string,
  expectedFingerprint: RepoFingerprint,
  ops: GitOperation[],
  activeWorktree: string | null = null
): Promise<PlanOutcome> =>
  invoke("apply_plan", {
    repoPath,
    expectedFingerprint,
    ops,
    activeWorktree,
  });

export const continuePlan = (
  repoPath: string,
  activeWorktree: string | null = null
): Promise<PlanOutcome> => invoke("continue_plan", { repoPath, activeWorktree });

export const abortCurrentStep = (
  repoPath: string,
  activeWorktree: string | null = null
): Promise<PlanOutcome> =>
  invoke("abort_current_step", { repoPath, activeWorktree });

export const rollbackWholePlan = (
  repoPath: string,
  activeWorktree: string | null = null
): Promise<PlanOutcome> =>
  invoke("rollback_whole_plan", { repoPath, activeWorktree });

// ---- conflicts -------------------------------------------------------------

export const getConflicts = (worktreePath: string): Promise<ConflictFileSummary[]> =>
  invoke("get_conflicts", { worktreePath });

export const getConflictStages = (
  worktreePath: string,
  filePath: string
): Promise<ConflictStages> =>
  invoke("get_conflict_stages", { worktreePath, filePath });

export const resolveConflictFile = (
  worktreePath: string,
  filePath: string,
  resolution: ConflictResolution
): Promise<void> =>
  invoke("resolve_conflict_file", { worktreePath, filePath, resolution });

// ---- cherry-pick picker ----------------------------------------------------

export const analyzeCherryPick = (
  repoPath: string,
  source: CherryPickSource,
  targetBranch: string
): Promise<CherryPickAnalysis> =>
  invoke("analyze_cherry_pick", { repoPath, source, targetBranch });

/** Slower patch-id pass: hashes whose change is probably already in target. */
export const findCherryPickEquivalents = (
  repoPath: string,
  targetBranch: string,
  hashes: string[]
): Promise<string[]> =>
  invoke("find_cherry_pick_equivalents", { repoPath, targetBranch, hashes });

// ---- command log -----------------------------------------------------------

export const queryCliLogs = (
  repoPath?: string | null,
  search?: string | null,
  limit = 100
): Promise<CommandLogEntry[]> =>
  invoke("query_cli_logs", {
    repoPath: repoPath ?? null,
    search: search ?? null,
    limit,
  });

export interface TerminalCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  cwd: string;
  durationMs: number;
}

export type HunkPatchMode = "stage" | "unstage" | "discard";

export const applyHunkPatch = (
  worktreePath: string,
  patch: string,
  mode: HunkPatchMode
): Promise<void> =>
  invoke("apply_hunk_patch", { worktreePath, patch, mode });

export const runTerminalCommand = (
  cwd: string,
  command: string
): Promise<TerminalCommandResult> =>
  invoke("run_terminal_command", { cwd, command });

export const terminalSpawn = (
  cwd: string | null,
  cols: number,
  rows: number
): Promise<string> =>
  invoke("terminal_spawn", { cwd, cols, rows });

export const terminalWrite = (
  sessionId: string,
  data: string
): Promise<void> =>
  invoke("terminal_write", { sessionId, data });

export const terminalResize = (
  sessionId: string,
  cols: number,
  rows: number
): Promise<void> =>
  invoke("terminal_resize", { sessionId, cols, rows });

export const terminalKill = (sessionId: string): Promise<void> =>
  invoke("terminal_kill", { sessionId });

export const openExternal = (url: string): Promise<void> =>
  invoke("open_external", { url });
