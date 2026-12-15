import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GitGraph, computeGraphLayout } from "../components/GitGraph";
import { useJustGitStore } from "../store/useJustGitStore";
import type { RepoSnapshot } from "../types/git";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getFileDiff: vi.fn(),
  getCommitFiles: vi.fn(),
  getCommitDiff: vi.fn(),
  explainGitOperation: vi.fn(),
  simulatePlan: vi.fn(),
  applyPlan: vi.fn(),
  getConflicts: vi.fn(),
  getConflictStages: vi.fn(),
  resolveConflictFile: vi.fn(),
  continuePlan: vi.fn(),
  abortCurrentStep: vi.fn(),
  rollbackWholePlan: vi.fn(),
  queryCliLogs: vi.fn(),
}));

function makeSnapshot(files: number): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [],
    branches: [],
    commits: [
      {
        hash: "aaaaaaa1",
        shortHash: "aaaaaaa",
        parents: ["bbbbbbb2", "ccccccc3"],
        message: "Merge feat/a",
        author: "dev",
        date: "2026-12-15T10:00:00Z",
        refs: ["HEAD -> main"],
      },
      {
        hash: "bbbbbbb2",
        shortHash: "bbbbbbb",
        parents: ["ddddddd4"],
        message: "feat: login",
        author: "dev",
        date: "2026-12-15T09:00:00Z",
        refs: [],
      },
      {
        hash: "ccccccc3",
        shortHash: "ccccccc",
        parents: ["ddddddd4"],
        message: "init repo",
        author: "dev",
        date: "2026-12-15T08:00:00Z",
        refs: [],
      },
      {
        hash: "ddddddd4",
        shortHash: "ddddddd",
        parents: [],
        message: "root commit",
        author: "dev",
        date: "2026-12-15T07:00:00Z",
        refs: [],
      },
    ],
    activeStatus: {
      branch: "main",
      headOid: "aaaaaaa1",
      ahead: 0,
      behind: 0,
      files: Array.from({ length: files }, (_, i) => ({
        path: `f${i}.ts`,
        indexStatus: ".",
        worktreeStatus: "M",
        untracked: false,
        unmerged: false,
      })),
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

describe("computeGraphLayout", () => {
  it("assigns lanes for merges and forked commits", () => {
    const layout = computeGraphLayout([
      { hash: "A", parents: ["B", "C"] },
      { hash: "B", parents: ["D"] },
      { hash: "C", parents: ["D"] },
      { hash: "D", parents: [] },
    ]);
    expect(layout.nodeLanes).toEqual([0, 0, 1, 0]);
    expect(layout.maxLanes).toBe(2);
    expect(layout.edges).toEqual(
      expect.arrayContaining([
        { fromRow: 0, fromLane: 0, toLane: 0 },
        { fromRow: 0, fromLane: 0, toLane: 1 },
        { fromRow: 2, fromLane: 1, toLane: 0 },
      ])
    );
    expect(layout.passThroughs).toEqual(
      expect.arrayContaining([
        { row: 1, lane: 1 },
        { row: 2, lane: 0 },
      ])
    );
  });
});

describe("GitGraph", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useJustGitStore.setState({
      repoPath: "/repo",
      selectedTarget: { type: "wip" },
      snapshot: makeSnapshot(1),
      simulation: {
        fingerprint: { branchHeads: {}, worktreeStatuses: {} },
        steps: [],
        virtualCommits: [
          {
            hash: "v8888888",
            shortHash: "v888888",
            parents: ["aaaaaaa1"],
            message: "预览提交",
            branch: "main",
            stepId: "op-1",
          },
        ],
        virtualRefs: { main: "v8888888" },
        canApply: true,
      },
    });
  });

  it("renders multi-lane SVG bezier edges, WIP row, and preview nodes with toggle", () => {
    render(<GitGraph />);

    expect(screen.getAllByTestId("real-commit-node")).toHaveLength(4);
    expect(screen.getAllByTestId("virtual-commit-node")).toHaveLength(1);
    expect(screen.getByTestId("wip-row")).toBeInTheDocument();
    expect(screen.getByText("// WIP")).toBeInTheDocument();
    expect(screen.getByText("1 个文件有改动")).toBeInTheDocument();
    expect(screen.getAllByTestId("graph-curve").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("预览提交")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /仅看当前/ }));
    expect(screen.queryAllByTestId("virtual-commit-node")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /叠加预览/ }));
    expect(screen.getAllByTestId("virtual-commit-node")).toHaveLength(1);
  });

  it("selects WIP and historical commits into the inspector target", () => {
    render(<GitGraph />);
    fireEvent.click(screen.getByTestId("wip-row"));
    expect(useJustGitStore.getState().selectedTarget).toEqual({ type: "wip" });

    fireEvent.click(screen.getByText("feat: login"));
    expect(useJustGitStore.getState().selectedTarget).toEqual({
      type: "commit",
      hash: "bbbbbbb2",
    });
  });

  it("hides WIP row when worktree is clean", () => {
    useJustGitStore.setState({ snapshot: makeSnapshot(0) });
    render(<GitGraph />);
    expect(screen.queryByTestId("wip-row")).not.toBeInTheDocument();
  });
});
