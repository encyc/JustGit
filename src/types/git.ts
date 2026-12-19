export interface Message {
  code: string;
  params?: Record<string, string>;
}

export interface ApiError {
  code: string;
  params?: Record<string, string>;
  detail?: string;
}

export type ThemeMode = "system" | "light" | "dark";
export type Locale = "zh-CN" | "en-US";

export type DiffViewMode = "inline" | "split";
export type DiffScope = "diff" | "full";

export interface GlobalSettings {
  pullMode: PullMode;
  theme: ThemeMode;
  locale: Locale;
  diffViewMode: DiffViewMode;
  diffScope: DiffScope;
  fetchPrune: boolean;
  pushSetUpstream: boolean;
  stashIncludeUntracked: boolean;
  cliLogLimit: number;
  openLogOnApply: boolean;
}

export interface ProjectSettings {
  worktreeRoot: string;
}

export interface Settings {
  version: number;
  global: GlobalSettings;
  projects: Record<string, ProjectSettings>;
}

export type SelectedDiffFile =
  | { source: "wip"; path: string }
  | { source: "commit"; hash: string; path: string }
  | { source: "commitToWip"; hash: string; path: string };

export type MergeStrategy = "ffOnly" | "noFf" | "squash";

export type Reversibility = "safe" | "recoverableViaReflog" | "destructive";

export type OperationKind =
  | {
      type: "commit";
      files: string[];
      message: string;
      amend?: boolean;
      /** Commit with no changes at all (`--allow-empty`). */
      allowEmpty?: boolean;
      /** GPG/SSH-signed commit (`-S`). */
      sign?: boolean;
    }
  | { type: "branchCreate"; name: string; startPoint: string }
  | { type: "branchSwitch"; branch: string }
  | { type: "branchRename"; from: string; to: string }
  | { type: "branchDelete"; branch: string; force: boolean }
  | { type: "remoteBranchDelete"; remote: string; branch: string }
  | {
      type: "merge";
      sourceBranch: string;
      targetBranch: string;
      strategy: MergeStrategy;
      squashMessage?: string | null;
    }
  | {
      type: "worktreeAdd";
      path: string;
      branch: string;
      createBranch: boolean;
      startPoint?: string | null;
    }
  | { type: "worktreeRemove"; path: string; force: boolean }
  /** `remote: null` fetches every configured remote (`--all`). */
  | { type: "fetch"; remote: string | null; prune: boolean; tags: boolean }
  | { type: "pull"; remote: string; mode: PullMode }
  | { type: "push"; remote: string; branch: string; setUpstream: boolean }
  | {
      type: "stashPush";
      message?: string | null;
      includeUntracked: boolean;
      files?: string[];
    }
  | { type: "stage"; files: string[] }
  | { type: "unstage"; files: string[] }
  | { type: "discard"; files: string[] }
  | { type: "stashApply"; index: number }
  | { type: "stashPop"; index: number }
  | { type: "stashDrop"; index: number }
  | {
      type: "cherryPick";
      commits: string[];
      targetBranch: string;
      mainlineParent?: number | null;
      noCommit?: boolean;
      message?: string | null;
      keepEmpty?: boolean;
    }
  /** Commits arrive newest first: later commits are undone before earlier ones. */
  | { type: "revert"; commits: string[] }
  | { type: "reset"; target: string; mode: ResetMode }
  | { type: "rebase"; upstream: string }
  | {
      type: "tagCreate";
      name: string;
      target: string;
      message?: string | null;
    }
  | { type: "tagDelete"; name: string }
  | { type: "tagPush"; remote: string; tag: string }
  /** `upstream: null` stops tracking (`--unset-upstream`). */
  | { type: "setUpstream"; branch: string; upstream: string | null }
  | { type: "worktreePrune" }
  /** Branch at the stash's base commit with the stash applied there. */
  | { type: "stashBranch"; name: string; index: number }
  | { type: "stashClear" }
  /** `value: null` removes the key (`config --unset`). */
  | { type: "configSet"; key: string; value: string | null }
  | { type: "remoteAdd"; name: string; url: string }
  | { type: "remoteSetUrl"; name: string; url: string }
  | { type: "remoteRename"; from: string; to: string }
  | { type: "remoteDelete"; name: string }
  /** Detached checkout of one commit (`switch --detach`). */
  | { type: "checkoutCommit"; hash: string }
  /** Apply mail-formatted patches (`git am -3`). */
  | { type: "patchApply"; files: string[] }
  /** Interactive rebase todo, oldest first; squashes fold into the
   *  previous kept step and rewords carry the final message. */
  | {
      type: "rebaseInteractive";
      upstream: string;
      steps: RebaseStep[];
    }
  | { type: "worktreeLock"; path: string; locked: boolean }
  | { type: "worktreeMove"; from: string; to: string };

export type ResetMode = "soft" | "mixed" | "hard";

export type PullMode = "merge" | "ffOnly" | "rebase";

/** One line of an interactive rebase todo, in application order. */
export type RebaseStep =
  | { action: "pick"; hash: string }
  | { action: "squash"; hash: string; message: string }
  | { action: "fixup"; hash: string }
  | { action: "reword"; hash: string; message: string }
  | { action: "drop"; hash: string };

export interface TagEntry {
  name: string;
  /** Tag object for annotated tags, commit for lightweight ones. */
  oid: string;
  annotated: boolean;
  /** The commit the tag points at. */
  targetOid: string;
}

export type CherryPickSource =
  { mode: "branch"; reference: string } | { mode: "commits"; hashes: string[] };

export type CherryPickInclusion = "alreadyIncluded" | "notIncluded";

export interface CherryPickParent {
  hash: string;
  shortHash: string;
  subject: string;
  /** Branch-relative name (`main~3`), empty when no local branch reaches it. */
  name: string;
}

export interface CherryPickCommitInfo {
  hash: string;
  shortHash: string;
  parents: CherryPickParent[];
  subject: string;
  author: string;
  date: string;
  inclusion: CherryPickInclusion;
}

export interface CherryPickAnalysis {
  /** Display order, newest first. */
  commits: CherryPickCommitInfo[];
  /** Full ids in the order they are applied: ancestors first. */
  applyOrder: string[];
}

export interface GitOperation {
  id: string;
  worktreePath: string;
  kind: OperationKind;
}

export interface FlagExplanation {
  flag: string;
  meaning: Message;
}

export interface CliCommandSpec {
  program: string;
  args: string[];
  display: string;
  summary: Message;
  flags: FlagExplanation[];
}

export interface OperationExplanation {
  title: Message;
  consequence: Message;
  reversibility: Reversibility;
  commands: CliCommandSpec[];
}

export interface GitVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export interface FileStatusEntry {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  untracked: boolean;
  unmerged: boolean;
}

export interface WorktreeStatus {
  branch: string | null;
  headOid: string | null;
  ahead: number;
  behind: number;
  files: FileStatusEntry[];
  hasConflicts: boolean;
  operationInProgress: "none" | "merge" | "squashMerge" | "cherryPick" | "revert" | "rebase";
}

export interface BranchInfo {
  name: string;
  headOid: string;
  isCurrent: boolean;
  upstream?: string | null;
  checkedOutIn?: string | null;
  /** Committer date of the tip commit, in unix seconds (0 when unknown). */
  committedAt?: number;
}

export interface RemoteBranchInfo {
  name: string;
  remote: string;
  branch: string;
  headOid: string;
}

export interface ImagePreview {
  mimeType: string;
  dataUrl: string;
}

export interface FileContentPreview {
  exists: boolean;
  binary: boolean;
  content: string | null;
  /** Raster image bytes for formats the webview can render; `binary` stays true. */
  image?: ImagePreview | null;
  /** The image has a known signature but exceeds the preview size cap. */
  imageTooLarge?: boolean;
}

export interface StashEntry {
  index: number;
  refname: string;
  hash: string;
  message: string;
  date: string;
}

/** One `git config --local` line, key and raw value. */
export interface ConfigEntry {
  key: string;
  value: string;
}

/** One remote's name and its fetch URL. */
export interface RemoteUrlEntry {
  name: string;
  url: string;
}

export interface WorktreeInfo {
  path: string;
  headOid: string;
  branch: string | null;
  isMain: boolean;
  isBare: boolean;
  isDirty: boolean;
  dirtyCount: number;
  /** Locked against prune and move. */
  locked?: boolean;
  /** Committer date of the worktree's HEAD commit, unix seconds (0 if unknown). */
  committedAt?: number;
}

export interface CommitFileEntry {
  path: string;
  status: string;
}

export interface ProjectRecord {
  path: string;
  name: string;
  lastOpenedAt: string;
}

export type InspectorTarget = { type: "wip" } | { type: "commit"; hash: string };

export interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  message: string;
  author: string;
  date: string;
  refs: string[];
  /** `git log %G?`: present when the commit carries a signature. */
  signature?: string;
}

export interface RepoFingerprint {
  branchHeads: Record<string, string>;
  worktreeStatuses: Record<string, string>;
}

export type StepStatus =
  "ready" | "warning" | "conflictPredicted" | "blockedByPrevious" | "invalid";

export interface FileDiffStat {
  path: string;
  status: string;
}

export interface VirtualCommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  message: string;
  branch: string;
  stepId: string;
}

export interface StepSimulation {
  opId: string;
  status: StepStatus;
  message: Message;
  /** Cautions beyond `message` (skipped picks, gaps between picks). */
  warnings?: Message[];
  predictedConflicts: string[];
  diffSummary: FileDiffStat[];
  createdCommitHash?: string | null;
  explanation: OperationExplanation;
}

export interface SimulationResult {
  fingerprint: RepoFingerprint;
  steps: StepSimulation[];
  virtualCommits: VirtualCommitNode[];
  virtualRefs: Record<string, string>;
  canApply: boolean;
}

export type ExecutionState =
  "idle" | "executing" | "conflictPaused" | "completed" | "aborted" | "failed" | "recovery";

export type CherryPickCommitStatus = "pending" | "applied" | "conflicted" | "skipped" | "staged";

export interface CherryPickCommitState {
  hash: string;
  subject: string;
  status: CherryPickCommitStatus;
  newHash?: string | null;
}

export interface ExecutionSnapshot {
  sessionId: string;
  state: ExecutionState;
  currentIndex: number;
  totalSteps: number;
  activeWorktree?: string | null;
  conflictedFiles: string[];
  errorMessage?: Message | null;
  errorDetail?: string | null;
  warnings: Message[];
  cherryPickProgress?: CherryPickCommitState[] | null;
  cherryPickTarget?: string | null;
  /** Backend attestation that the completed journal has exact undo records. */
  canUndo?: boolean;
}

/** What a write operation returns: the execution state plus everything the
 * workspace needs to converge (refreshed snapshot + recent CLI logs). */
/** Payload of the `repo-changed` event: which paths triggered the refresh. */
export interface RepoChangedEvent {
  repoId: string;
  paths: string[];
}

export interface PlanOutcome {
  execution: ExecutionSnapshot;
  snapshot: RepoSnapshot;
  logs: CommandLogEntry[];
}

export interface RepoSnapshot {
  repoPath: string;
  commonDir: string;
  worktrees: WorktreeInfo[];
  branches: BranchInfo[];
  commits: CommitNode[];
  activeStatus: WorktreeStatus;
  recovery: ExecutionSnapshot | null;
  remotes?: string[];
  remoteBranches?: RemoteBranchInfo[];
  stashes?: StashEntry[];
  tags?: TagEntry[];
}

export interface ConflictFileSummary {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
}

export interface ConflictStages {
  path: string;
  base: string | null;
  current: string | null;
  incoming: string | null;
  working: string | null;
  isDeleteConflict: boolean;
}

export type ConflictResolution = { type: "keepContent"; content: string } | { type: "deleteFile" };

export interface BlameLine {
  /** 1-based line number in the viewed (worktree or requested ref) version. */
  lineNo: number;
  commitHash: string;
  origLine: number;
  author: string;
  /** Author time of the introducing commit, unix seconds. */
  time: number;
  summary: string;
  content: string;
}

export interface ReflogEntry {
  /** git's own position marker, `HEAD@{n}`. */
  selector: string;
  oid: string;
  action: string;
}

export interface CompareResult {
  /** Commits reachable from head but not base, newest first. */
  commits: CommitNode[];
  /** Files changed from the merge base (`base...head`). */
  files: CommitFileEntry[];
}

export interface CommandLogEntry {
  id: string;
  timestamp: string;
  repoPath: string;
  opKind: string;
  summary: Message;
  command: string;
  args: string[];
  exitCode: number;
  durationMs: number;
}
