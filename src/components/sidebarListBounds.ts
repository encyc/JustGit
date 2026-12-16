/** Shared sizing for the sidebar's scrollable lists (worktrees, branches, PRs).
 *  An expanded list keeps a lower and an upper bound and scrolls inside them,
 *  so a long list cannot push the rest of the sidebar out of reach. */
export const SIDEBAR_LIST_MIN_HEIGHT = "min-h-[56px]";
const SCROLL = "overflow-y-auto overscroll-contain";

/** Two-line rows (worktree, PR). */
export const WORKTREE_LIST_MAX_HEIGHT = "max-h-[208px]";
export const PR_LIST_MAX_HEIGHT = "max-h-[208px]";
/** One-line rows, so more of them fit in the same space. */
export const BRANCH_LIST_MAX_HEIGHT = "max-h-[232px]";

/** Empty lists take no room at all; a no-match / empty line shows instead. */
export function sidebarListBounds(maxHeight: string, count: number): string {
  return count > 0 ? `${SIDEBAR_LIST_MIN_HEIGHT} ${maxHeight} ${SCROLL}` : "";
}
