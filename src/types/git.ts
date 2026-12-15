export type MergeStrategy = "ffOnly" | "noFf" | "squash";

export type Reversibility = "safe" | "recoverableViaReflog" | "destructive";

export type OperationKind =
  | { type: "commit"; files: string[]; message: string }
  | { type: "branchCreate"; name: string; startPoint: string }
  | { type: "branchSwitch"; branch: string }
  | { type: "branchDelete"; branch: string; force: boolean }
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
  | { type: "worktreeRemove"; path: string; force: boolean };

export interface GitOperation {
  id: string;
  worktreePath: string;
  kind: OperationKind;
}

export interface FlagExplanation {
  flag: string;
  meaningZh: string;
}

export interface CliCommandSpec {
  program: string;
  args: string[];
  display: string;
  summaryZh: string;
  flags: FlagExplanation[];
}

export interface OperationExplanation {
  titleZh: string;
  consequenceZh: string;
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
  operationInProgress: "none" | "merge" | "squashMerge" | "cherryPick" | "rebase";
}

export interface BranchInfo {
  name: string;
  headOid: string;
  isCurrent: boolean;
  upstream?: string | null;
  checkedOutIn?: string | null;
}

export interface WorktreeInfo {
  path: string;
  headOid: string;
  branch: string | null;
  isMain: boolean;
  isBare: boolean;
  isDirty: boolean;
  dirtyCount: number;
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

export type InspectorTarget =
  | { type: "wip" }
  | { type: "commit"; hash: string };

export interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  message: string;
  author: string;
  date: string;
  refs: string[];
}

export interface RepoFingerprint {
  branchHeads: Record<string, string>;
  worktreeStatuses: Record<string, string>;
}

export type StepStatus =
  | "ready"
  | "warning"
  | "conflictPredicted"
  | "blockedByPrevious"
  | "invalid";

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
  messageZh: string;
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
  | "idle"
  | "executing"
  | "conflictPaused"
  | "completed"
  | "aborted"
  | "failed"
  | "recovery";

export interface ExecutionSnapshot {
  sessionId: string;
  state: ExecutionState;
  currentIndex: number;
  totalSteps: number;
  activeWorktree?: string | null;
  conflictedFiles: string[];
  errorMessage?: string | null;
  warnings: string[];
}

export interface RepoSnapshot {
  repoPath: string;
  commonDir: string;
  worktrees: WorktreeInfo[];
  branches: BranchInfo[];
  commits: CommitNode[];
  activeStatus: WorktreeStatus;
  recovery: ExecutionSnapshot | null;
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

export type ConflictResolution =
  | { type: "keepContent"; content: string }
  | { type: "deleteFile" };

export interface CommandLogEntry {
  id: string;
  timestamp: string;
  repoPath: string;
  opKind: string;
  summaryZh: string;
  command: string;
  args: string[];
  exitCode: number;
  durationMs: number;
}
