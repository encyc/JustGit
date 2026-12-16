import { describe, expect, it } from "vitest";
import type { BranchInfo, WorktreeInfo } from "../types/git";
import {
  filterBranches,
  filterWorktrees,
  sortBranches,
  sortWorktrees,
} from "../utils/sidebarOrder";

function wt(overrides: Partial<WorktreeInfo> & { path: string }): WorktreeInfo {
  return {
    headOid: "aaa1111",
    branch: null,
    isMain: false,
    isBare: false,
    isDirty: false,
    dirtyCount: 0,
    ...overrides,
  };
}

function branch(
  overrides: Partial<BranchInfo> & { name: string }
): BranchInfo {
  return { headOid: "aaa1111", isCurrent: false, ...overrides };
}

describe("sortWorktrees", () => {
  it("keeps the main worktree first even when it is the oldest", () => {
    const worktrees = [
      wt({ path: "/wt/old", branch: "feat/old", committedAt: 100 }),
      wt({ path: "/repo", branch: "main", isMain: true, committedAt: 10 }),
      wt({ path: "/wt/new", branch: "feat/new", committedAt: 900 }),
    ];
    expect(sortWorktrees(worktrees).map((w) => w.path)).toEqual([
      "/repo",
      "/wt/new",
      "/wt/old",
    ]);
  });

  it("puts undated worktrees last, keeps ties in order, and does not mutate", () => {
    const worktrees = [
      wt({ path: "/wt/a", committedAt: 500 }),
      wt({ path: "/wt/undated" }),
      wt({ path: "/wt/b", committedAt: 500 }),
      wt({ path: "/wt/c", committedAt: 800 }),
    ];
    const original = worktrees.map((w) => w.path);
    expect(sortWorktrees(worktrees).map((w) => w.path)).toEqual([
      "/wt/c",
      "/wt/a",
      "/wt/b",
      "/wt/undated",
    ]);
    expect(worktrees.map((w) => w.path)).toEqual(original);
  });

  it("pins a worktree checked out on main as well", () => {
    const worktrees = [
      wt({ path: "/wt/feat", branch: "feat/x", committedAt: 900 }),
      wt({ path: "/wt/main", branch: "main", committedAt: 10 }),
    ];
    expect(sortWorktrees(worktrees).map((w) => w.path)).toEqual([
      "/wt/main",
      "/wt/feat",
    ]);
  });
});

describe("sortBranches", () => {
  it("keeps main first and sorts the rest newest first", () => {
    const branches = [
      branch({ name: "feat/old", committedAt: 100 }),
      branch({ name: "main", isCurrent: true, committedAt: 50 }),
      branch({ name: "feat/new", committedAt: 300 }),
    ];
    expect(sortBranches(branches).map((b) => b.name)).toEqual([
      "main",
      "feat/new",
      "feat/old",
    ]);
  });

  it("handles missing timestamps and an absent main", () => {
    const branches = [
      branch({ name: "feat/a" }),
      branch({ name: "feat/b", committedAt: 20 }),
      branch({ name: "feat/c", committedAt: 10 }),
    ];
    expect(sortBranches(branches).map((b) => b.name)).toEqual([
      "feat/b",
      "feat/c",
      "feat/a",
    ]);
  });
});

describe("filterWorktrees / filterBranches", () => {
  const worktrees = [
    wt({ path: "/repo", branch: "main" }),
    wt({ path: "/repo-wt/Feature-Login", branch: "feat/login" }),
  ];
  const branches = [
    branch({ name: "main" }),
    branch({ name: "feat/login" }),
    branch({ name: "fix/typo" }),
  ];

  it("matches case-insensitively on branch or path and trims the query", () => {
    expect(
      filterWorktrees(worktrees, "  LOGIN ").map((w) => w.path)
    ).toEqual(["/repo-wt/Feature-Login"]);
    expect(filterWorktrees(worktrees, "feature").map((w) => w.path)).toEqual([
      "/repo-wt/Feature-Login",
    ]);
    expect(filterBranches(branches, "FIX").map((b) => b.name)).toEqual([
      "fix/typo",
    ]);
  });

  it("returns everything for a blank query and nothing for a miss", () => {
    expect(filterWorktrees(worktrees, "   ")).toEqual(worktrees);
    expect(filterBranches(branches, "")).toEqual(branches);
    expect(filterWorktrees(worktrees, "zzz")).toEqual([]);
    expect(filterBranches(branches, "zzz")).toEqual([]);
  });
});
