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
  getWorktreeStatus: vi.fn(),
  fetchDiff: vi.fn(),
  fetchFileContent: vi.fn(),
  fetchCommitFiles: vi.fn(),
  explainGitOperation: vi.fn(),
  simulatePlan: vi.fn(),
  applyPlan: vi.fn(),
  getConflicts: vi.fn(),
  getConflictStages: vi.fn(),
  resolveConflictFile: vi.fn(),
  continuePlan: vi.fn(),
  abortCurrentStep: vi.fn(),
  rollbackWholePlan: vi.fn(),
  fetchRemoteUrls: vi.fn(async () => []),
  fetchRecentCommitMessages: vi.fn(async () => []),
  queryCliLogs: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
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
    vi.mocked(tauriApi.fetchCommitFiles).mockResolvedValue([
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
    expect(tauriApi.fetchCommitFiles).toHaveBeenCalledWith("/repo", "bbbbbbb2");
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

  it("reserves a dedicated SVG strip and offsets the expanded panel beside it", async () => {
    const { container } = render(<GitGraph />);
    fireEvent.click(screen.getByText("feat: login"));
    await waitFor(() =>
      expect(screen.getByText("修改文件（1）")).toBeInTheDocument()
    );

    const svg = container.querySelector('[data-testid="graph-svg"]');
    expect(svg).toBeTruthy();
    const svgWidth = Number(svg?.getAttribute("width"));
    expect(svgWidth).toBeGreaterThan(0);

    const panel = screen.getByTestId("commit-inline-panel");
    expect(panel.className).toContain("border-l");
    expect(panel.style.height).toBe("");
    expect(panel.className).not.toMatch(/max-h|min-h/);
    const marginLeft = Number.parseFloat(panel.style.marginLeft);
    expect(marginLeft).toBeGreaterThanOrEqual(svgWidth);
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
      expect(tauriApi.fetchCommitFiles).toHaveBeenCalledWith("/repo", "ddddddd4")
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

  it("multi-selects commits with meta-click and offers cherry-pick on the selection", () => {
    const onOpenCherryPick = vi.fn();
    render(<GitGraph onOpenCherryPick={onOpenCherryPick} />);

    fireEvent.click(screen.getByText("feat: login"), { metaKey: true });
    fireEvent.click(screen.getByText("root commit"), { metaKey: true });
    expect(screen.getByTestId("graph-selection-bar")).toHaveTextContent(
      "已选 2 个提交"
    );

    fireEvent.contextMenu(screen.getByText("feat: login"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Cherry-pick 选中的 2 个提交…" })
    );
    // newest first, as rows are listed
    expect(onOpenCherryPick).toHaveBeenCalledWith(["bbbbbbb2", "ddddddd4"]);

    fireEvent.click(screen.getByRole("button", { name: "Cherry-pick 已选…" }));
    expect(onOpenCherryPick).toHaveBeenLastCalledWith(["bbbbbbb2", "ddddddd4"]);

    fireEvent.click(screen.getByRole("button", { name: "取消选择" }));
    expect(screen.queryByTestId("graph-selection-bar")).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByText("init repo"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cherry-pick 此提交…" }));
    expect(onOpenCherryPick).toHaveBeenLastCalledWith(["ccccccc3"]);
  });

  it("extends a range with shift-click and toggles single commits from the menu", () => {
    render(<GitGraph />);
    fireEvent.click(screen.getByText("Merge feat/a"), { metaKey: true });
    fireEvent.click(screen.getByText("root commit"), { shiftKey: true });
    // rows in range: aaaaaaa1, bbbbbbb2, ccccccc3, ddddddd4
    expect(screen.getByTestId("graph-selection-bar")).toHaveTextContent(
      "已选 4 个提交"
    );

    fireEvent.contextMenu(screen.getByText("feat: login"));
    fireEvent.click(screen.getByRole("menuitem", { name: "多选此提交" }));
    expect(screen.getByTestId("graph-selection-bar")).toHaveTextContent(
      "已选 3 个提交"
    );
  });

  it("shows empty state when there are no commits", () => {
    const snap = makeSnapshot(0);
    snap.commits = [];
    useJustGitStore.setState({ snapshot: snap, simulation: null });
    render(<GitGraph />);
    expect(screen.getByText("当前仓库还没有提交记录。")).toBeInTheDocument();
  });
});
