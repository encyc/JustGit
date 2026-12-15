import { describe, expect, it } from "vitest";
import {
  defaultTargetFor,
  isStaged,
  isStagedOnly,
  preSelectedFiles,
  rootFor,
} from "../workspace/intent";
import type { FileStatusEntry, RepoSnapshot } from "../types/git";
import { emptySnapshot } from "./helpers";

function entry(
  path: string,
  indexStatus: string,
  worktreeStatus: string
): FileStatusEntry {
  return {
    path,
    indexStatus,
    worktreeStatus,
    untracked: indexStatus === "?" || worktreeStatus === "?",
    unmerged: false,
  };
}

function snapshotWith(
  files: FileStatusEntry[],
  commits: RepoSnapshot["commits"] = []
): RepoSnapshot {
  const snapshot = emptySnapshot();
  return {
    ...snapshot,
    commits,
    activeStatus: { ...snapshot.activeStatus, files },
  };
}

describe("workspace intent", () => {
  it("lands on the working tree when there are changes", () => {
    expect(defaultTargetFor(null)).toEqual({ type: "wip" });
    const dirty = snapshotWith([entry("a.ts", ".", "M")]);
    expect(defaultTargetFor(dirty)).toEqual({ type: "wip" });
  });

  it("lands on the newest commit when the worktree is clean", () => {
    const clean = snapshotWith(
      [],
      [
        {
          hash: "bbb2222",
          shortHash: "bbb2222",
          parents: [],
          message: "latest",
          author: "me",
          date: "2026-12-15",
          refs: [],
        },
      ]
    );
    expect(defaultTargetFor(clean)).toEqual({ type: "commit", hash: "bbb2222" });
    expect(defaultTargetFor(snapshotWith([]))).toEqual({ type: "wip" });
  });

  it("scopes wip targets to the worktree and commit targets to the repo", () => {
    const ctx = { repoPath: "/repo", worktreePath: "/repo-wt" };
    expect(rootFor({ source: "wip", path: "a.ts" }, ctx)).toBe("/repo-wt");
    expect(rootFor({ source: "wip", path: "a.ts" }, { repoPath: "/repo", worktreePath: null })).toBe(
      "/repo"
    );
    expect(
      rootFor({ source: "commit", hash: "bbb", path: "a.ts" }, ctx)
    ).toBe("/repo");
  });

  it("treats a file whose only change is in the index as staged-only", () => {
    const snapshot = snapshotWith([
      entry("staged.ts", "M", "."),
      entry("mixed.ts", "M", "M"),
      entry("worktree.ts", ".", "M"),
    ]);
    expect(isStagedOnly(snapshot, "staged.ts")).toBe(true);
    expect(isStagedOnly(snapshot, "mixed.ts")).toBe(false);
    expect(isStagedOnly(snapshot, "worktree.ts")).toBe(false);
    expect(isStagedOnly(snapshot, "missing.ts")).toBe(false);
  });

  it("pre-selects only the files already in the index", () => {
    const files = [
      entry("staged.ts", "M", "."),
      entry("worktree.ts", ".", "M"),
      entry("untracked.ts", "?", "?"),
    ];
    expect(isStaged(files[0])).toBe(true);
    expect(preSelectedFiles(files)).toEqual(["staged.ts"]);
  });
});
