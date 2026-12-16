import type { BranchInfo, WorktreeInfo } from "../types/git";

/** The branch (and main worktree) that always stays at the top of its list. */
export const MAIN_BRANCH = "main";

function timestamp(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Most recent first, with the pinned entry on top no matter how old it is.
 * Ties keep their original order, and entries without a timestamp sink to the
 * bottom of their group.
 */
function sortRecent<T>(
  items: T[],
  pinned: (item: T) => boolean,
  at: (item: T) => number
): T[] {
  const position = new Map(items.map((item, index) => [item, index]));
  return [...items].sort((a, b) => {
    const pinnedA = pinned(a);
    const pinnedB = pinned(b);
    if (pinnedA !== pinnedB) return pinnedA ? -1 : 1;
    const byTime = timestamp(at(b)) - timestamp(at(a));
    if (byTime !== 0) return byTime;
    return (position.get(a) ?? 0) - (position.get(b) ?? 0);
  });
}

export function sortWorktrees(worktrees: WorktreeInfo[]): WorktreeInfo[] {
  return sortRecent(
    worktrees,
    (wt) => wt.isMain || wt.branch === MAIN_BRANCH,
    (wt) => wt.committedAt ?? 0
  );
}

export function sortBranches(branches: BranchInfo[]): BranchInfo[] {
  return sortRecent(
    branches,
    (b) => b.name === MAIN_BRANCH,
    (b) => b.committedAt ?? 0
  );
}

/** Case-insensitive match on the worktree's branch or path; blank query keeps all. */
export function filterWorktrees(
  worktrees: WorktreeInfo[],
  query: string
): WorktreeInfo[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return worktrees;
  return worktrees.filter(
    (wt) =>
      (wt.branch ?? "").toLowerCase().includes(needle) ||
      wt.path.toLowerCase().includes(needle)
  );
}

/** Case-insensitive match on the branch name; blank query keeps all. */
export function filterBranches(
  branches: BranchInfo[],
  query: string
): BranchInfo[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return branches;
  return branches.filter((b) => b.name.toLowerCase().includes(needle));
}
