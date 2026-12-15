import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GitGraph, computeGraphLayout } from "../components/GitGraph";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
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
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

function makeSnapshot(files: number, branches: RepoSnapshot["branches"] = []): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [],
    branches,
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
    vi.mocked(tauriApi.getCommitFiles).mockResolvedValue([
      { path: "src/a.ts", status: "M" },
    ]);
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      selectedTarget: { type: "wip" },
      selectedFile: null,
      diffTabs: [],
      focusedBranch: null,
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

  it("renders multi-lane SVG edges, commit rows, and preview nodes with toggle", () => {
    render(<GitGraph />);

    expect(screen.getAllByTestId("real-commit-node")).toHaveLength(4);
    expect(screen.getAllByTestId("virtual-commit-node")).toHaveLength(1);
    expect(screen.queryByTestId("wip-row")).not.toBeInTheDocument();
    expect(screen.getByText("图谱 (5)")).toBeInTheDocument();
    expect(screen.getAllByTestId("graph-curve").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("预览提交")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /仅看当前/ }));
    expect(screen.queryAllByTestId("virtual-commit-node")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /叠加预览/ }));
    expect(screen.getAllByTestId("virtual-commit-node")).toHaveLength(1);
  });

  it("expands inline file tree under the selected commit and clicking a file selects it", async () => {
    render(<GitGraph />);
    fireEvent.click(screen.getByText("feat: login"));

    expect(useJustGitStore.getState().selectedTarget).toEqual({
      type: "commit",
      hash: "bbbbbbb2",
    });
    expect(tauriApi.getCommitFiles).toHaveBeenCalledWith("/repo", "bbbbbbb2");
    await waitFor(() =>
      expect(screen.getByText("修改文件（1）")).toBeInTheDocument()
    );

    expect(screen.getByText("src")).toBeInTheDocument();
    fireEvent.click(screen.getByText("a.ts"));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "commit",
      hash: "bbbbbbb2",
      path: "src/a.ts",
    });
    expect(useJustGitStore.getState().diffTabs).toEqual([
      { source: "commit", hash: "bbbbbbb2", path: "src/a.ts" },
    ]);
  });

  it("collapses and expands the graph section", () => {
    render(<GitGraph />);
    expect(screen.getAllByTestId("real-commit-node")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "折叠 图谱" }));
    expect(screen.queryAllByTestId("real-commit-node")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "展开 图谱" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    fireEvent.click(screen.getByRole("button", { name: "展开 图谱" }));
    expect(screen.getAllByTestId("real-commit-node")).toHaveLength(4);
  });

  it("does not draw graph lines across the expanded file panel", async () => {
    const { container } = render(<GitGraph />);
    fireEvent.click(screen.getByText("feat: login"));
    await waitFor(() =>
      expect(screen.getByText("修改文件（1）")).toBeInTheDocument()
    );

    const lines = Array.from(container.querySelectorAll('[data-testid="graph-svg"] line'));
    for (const line of lines) {
      const y1 = Number(line.getAttribute("y1"));
      const y2 = Number(line.getAttribute("y2"));
      if (Number.isFinite(y1) && Number.isFinite(y2)) {
        expect(Math.abs(y2 - y1)).toBeLessThanOrEqual(26.01);
      }
    }
    const paths = Array.from(container.querySelectorAll('[data-testid="graph-svg"] path'));
    for (const path of paths) {
      const nums = (path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g) ?? [];
      const ys: number[] = [];
      for (let i = 0; i < nums.length; i += 2) ys.push(Number(nums[i + 1]));
      if (ys.length > 0) {
        expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(26.01);
      }
    }
  });

  it("only keeps one inline details panel open at a time", async () => {
    render(<GitGraph />);
    fireEvent.click(screen.getByText("feat: login"));
    await waitFor(() =>
      expect(screen.getByText("修改文件（1）")).toBeInTheDocument()
    );
    expect(screen.getAllByTestId("commit-inline-details")).toHaveLength(1);

    fireEvent.click(screen.getByText("root commit"));
    await waitFor(() =>
      expect(tauriApi.getCommitFiles).toHaveBeenCalledWith("/repo", "ddddddd4")
    );
    expect(screen.getAllByTestId("commit-inline-details")).toHaveLength(1);
  });

  it("focuses a branch read-only by dimming commits outside its reachable set", () => {
    useJustGitStore.setState({
      snapshot: makeSnapshot(1, [
        {
          name: "feature",
          headOid: "bbbbbbb2",
          isCurrent: false,
          checkedOutIn: null,
        },
        {
          name: "main",
          headOid: "aaaaaaa1",
          isCurrent: true,
          checkedOutIn: "/repo",
        },
      ]),
      focusedBranch: "feature",
    });
    render(<GitGraph />);

    expect(screen.getByText("聚焦：feature")).toBeInTheDocument();
    const reachableRow = screen
      .getByText("feat: login")
      .closest("[data-testid='real-commit-node']");
    const outsideRow = screen
      .getByText("Merge feat/a")
      .closest("[data-testid='real-commit-node']");
    expect(reachableRow?.className).not.toContain("opacity-35");
    expect(outsideRow?.className).toContain("opacity-35");
  });

  it("shows empty state when there are no commits", () => {
    const snap = makeSnapshot(0);
    snap.commits = [];
    useJustGitStore.setState({ snapshot: snap, simulation: null });
    render(<GitGraph />);
    expect(screen.getByText("当前仓库还没有提交记录。")).toBeInTheDocument();
  });
});
