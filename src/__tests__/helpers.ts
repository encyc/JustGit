import type { ExecutionSnapshot, PlanOutcome, RepoSnapshot } from "../types/git";

/** Smallest RepoSnapshot a write outcome can carry in tests. */
export function emptySnapshot(repoPath = "/repo"): RepoSnapshot {
  return {
    repoPath,
    commonDir: `${repoPath}/.git`,
    worktrees: [],
    branches: [],
    commits: [],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

export function executionSnapshot(
  overrides: Partial<ExecutionSnapshot> = {}
): ExecutionSnapshot {
  return {
    sessionId: "s",
    state: "completed",
    currentIndex: 0,
    totalSteps: 1,
    conflictedFiles: [],
    warnings: [],
    ...overrides,
  };
}

/** The outcome a write command returns: execution + converged snapshot + logs. */
export function planOutcome(
  snapshot: RepoSnapshot = emptySnapshot(),
  execution: Partial<ExecutionSnapshot> = {}
): PlanOutcome {
  return {
    execution: executionSnapshot(execution),
    snapshot,
    logs: [],
  };
}
