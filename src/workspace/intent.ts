//! 视图意图（workspace intent）：仓库状态到"默认看什么、选什么"的规则。
//!
//! Store 只持有 state 与调用；组件只负责渲染。凡是"Git 状态 → 界面落点"的
//! 判断都收在这里，便于单测，也避免同一条规则散落多份。

import type {
  FileStatusEntry,
  InspectorTarget,
  RepoSnapshot,
  SelectedDiffFile,
} from "../types/git";

/** Which inspector target a freshly loaded snapshot lands on. */
export function defaultTargetFor(snapshot: RepoSnapshot | null): InspectorTarget {
  if (!snapshot) return { type: "wip" };
  if (snapshot.activeStatus.files.length > 0) return { type: "wip" };
  const newest = snapshot.commits[0];
  return newest ? { type: "commit", hash: newest.hash } : { type: "wip" };
}

/**
 * The path that scopes a diff/content request: the worktree for `wip` targets
 * and the repository for `commit` targets.
 */
export function rootFor(
  target: SelectedDiffFile,
  ctx: { repoPath: string | null; worktreePath: string | null }
): string {
  if (target.source === "wip" || target.source === "commitToWip") {
    return ctx.worktreePath ?? ctx.repoPath ?? "";
  }
  return ctx.repoPath ?? "";
}

/** A file whose only pending change is in the index shows its staged diff. */
export function isStagedOnly(
  snapshot: RepoSnapshot | null,
  path: string
): boolean {
  const entry = snapshot?.activeStatus.files.find((f) => f.path === path);
  return (
    !!entry &&
    entry.indexStatus !== "." &&
    entry.indexStatus !== "?" &&
    entry.worktreeStatus === "."
  );
}

/** A file with anything in the index (as opposed to worktree-only or untracked). */
export function isStaged(entry: { indexStatus: string; worktreeStatus: string }): boolean {
  return entry.indexStatus !== "." && entry.indexStatus !== "?";
}

/** Files already in the index are pre-selected for the next commit. */
export function preSelectedFiles(files: FileStatusEntry[]): string[] {
  return files.filter(isStaged).map((f) => f.path);
}
