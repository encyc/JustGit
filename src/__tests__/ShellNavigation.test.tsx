import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProjectHub } from "../components/ProjectHub";
import { ProjectTabBar } from "../components/ProjectTabBar";
import { TopActionBar } from "../components/TopActionBar";
import { Sidebar } from "../components/Sidebar";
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
}));

function makeSnapshot(repoPath = "/repo"): RepoSnapshot {
  return {
    repoPath,
    commonDir: `${repoPath}/.git`,
    worktrees: [
      {
        path: repoPath,
        headOid: "aaa1111",
        branch: "main",
        isMain: true,
        isBare: false,
        isDirty: true,
        dirtyCount: 2,
      },
      {
        path: "/repo-wt",
        headOid: "bbb2222",
        branch: "feat/wt",
        isMain: false,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
      },
    ],
    branches: [
      { name: "main", headOid: "aaa1111", isCurrent: true, checkedOutIn: repoPath },
      { name: "feat/a", headOid: "ccc3333", isCurrent: false },
    ],
    commits: [
      {
        hash: "aaa1111",
        shortHash: "aaa1111",
        parents: [],
        message: "init repo",
        author: "dev",
        date: "2026-12-15T10:00:00Z",
        refs: ["HEAD -> main"],
      },
    ],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files: [
        {
          path: "a.ts",
          indexStatus: ".",
          worktreeStatus: "M",
          untracked: false,
          unmerged: false,
        },
      ],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

const readySimulation = {
  fingerprint: { branchHeads: {}, worktreeStatuses: {} },
  steps: [],
  virtualCommits: [],
  virtualRefs: {},
  canApply: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(makeSnapshot("/repo"));
  vi.mocked(tauriApi.openRepository).mockImplementation(async (p: string) =>
    makeSnapshot(p)
  );
  vi.mocked(tauriApi.applyPlan).mockResolvedValue({
    sessionId: "s",
    state: "completed",
    currentIndex: 0,
    totalSteps: 1,
    conflictedFiles: [],
    warnings: [],
  });
  useJustGitStore.setState({
    activeView: "workspace",
    recentProjects: [],
    openTabs: [],
    repoPath: "/Users/mac/JustGit",
    activeWorktreePath: "/Users/mac/JustGit",
    selectedTarget: { type: "wip" },
    inspectorTab: "details",
    snapshot: makeSnapshot("/Users/mac/JustGit"),
    planQueue: [],
    simulation: null,
    simulating: false,
    execution: null,
    errorBanner: null,
    staleWarning: null,
    toastMessage: null,
    gitVersion: { major: 2, minor: 54, patch: 0, raw: "git version 2.54.0" },
  });
});

describe("ProjectHub", () => {
  it("shows recent projects, opens on click, and removes from list", async () => {
    useJustGitStore.setState({
      activeView: "projects",
      recentProjects: [
        { path: "/a", name: "repoA", lastOpenedAt: "2026-12-15T10:00:00Z" },
        { path: "/b", name: "repoB", lastOpenedAt: "2026-12-15T09:00:00Z" },
      ],
    });
    render(<ProjectHub />);

    expect(screen.getByText("最近打开的项目 (2)")).toBeInTheDocument();
    expect(screen.getByText("repoA")).toBeInTheDocument();
    expect(screen.getByText("/b")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("移除 repoA"));
    expect(useJustGitStore.getState().recentProjects.map((p) => p.path)).toEqual([
      "/b",
    ]);

    fireEvent.click(screen.getByText("repoB"));
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/b")
    );
  });

  it("opens native folder picker and enters manual path with Enter", async () => {
    vi.mocked(tauriApi.pickRepositoryFolder).mockResolvedValue("/picked");
    render(<ProjectHub />);

    fireEvent.click(screen.getByRole("button", { name: /打开本地仓库文件夹/ }));
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/picked")
    );

    const input = screen.getByPlaceholderText(/或者直接粘贴本地路径/);
    fireEvent.change(input, { target: { value: "/manual" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/manual")
    );
  });
});

describe("ProjectTabBar", () => {
  it("renders project tabs, switches tabs, closes tab, and shows git version", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/repoA",
      openTabs: [
        { path: "/repoA", name: "repoA", lastOpenedAt: "2026-12-15T10:00:00Z" },
        { path: "/repoB", name: "repoB", lastOpenedAt: "2026-12-15T10:00:00Z" },
      ],
    });
    render(<ProjectTabBar />);

    expect(screen.getByText("git 2.54.0")).toBeInTheDocument();
    expect(screen.getByText("repoA")).toBeInTheDocument();
    expect(screen.getByText("repoB")).toBeInTheDocument();

    fireEvent.click(screen.getByText("repoB"));
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/repoB")
    );

    fireEvent.click(screen.getByLabelText("关闭 repoB"));
    await waitFor(() =>
      expect(useJustGitStore.getState().openTabs.map((t) => t.path)).toEqual([
        "/repoA",
      ])
    );

    fireEvent.click(screen.getByRole("button", { name: "项目" }));
    expect(useJustGitStore.getState().activeView).toBe("projects");
  });
});

describe("TopActionBar", () => {
  it("shows breadcrumb and switches inspector to plan", () => {
    const onMerge = vi.fn();
    render(
      <TopActionBar
        onOpenBranchCreate={vi.fn()}
        onOpenMerge={onMerge}
        onOpenWorktreeAdd={vi.fn()}
      />
    );
    const breadcrumb = screen.getByTestId("breadcrumb");
    expect(breadcrumb).toHaveTextContent("JustGit");
    expect(breadcrumb).toHaveTextContent("main");
    expect(screen.getByRole("button", { name: /新建分支/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /新建 Worktree/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /刷新/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /合并分支/ }));
    expect(onMerge).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /计划 \(0\)/ }));
    expect(useJustGitStore.getState().inspectorTab).toBe("plan");
  });

  it("shows Apply capsule only with a queue, disables it when cannot apply, and applies when ready", async () => {
    const op = {
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "branchCreate" as const, name: "feat/x", startPoint: "main" },
    };
    useJustGitStore.setState({
      repoPath: "/repo",
      planQueue: [op],
      simulation: { ...readySimulation, canApply: false },
    });
    const { unmount } = render(
      <TopActionBar
        onOpenBranchCreate={vi.fn()}
        onOpenMerge={vi.fn()}
        onOpenWorktreeAdd={vi.fn()}
      />
    );
    expect(screen.getByRole("button", { name: /Apply \(1\)/ })).toBeDisabled();
    unmount();

    useJustGitStore.setState({
      repoPath: "/repo",
      planQueue: [op],
      simulation: {
        ...readySimulation,
        fingerprint: { branchHeads: { main: "aaa" }, worktreeStatuses: {} },
        canApply: true,
      },
    });
    render(
      <TopActionBar
        onOpenBranchCreate={vi.fn()}
        onOpenMerge={vi.fn()}
        onOpenWorktreeAdd={vi.fn()}
      />
    );
    const applyBtn = screen.getByRole("button", { name: /Apply \(1\)/ });
    expect(applyBtn).toBeEnabled();
    fireEvent.click(applyBtn);
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
  });

  it("hides Apply capsule when queue is empty", () => {
    useJustGitStore.setState({ planQueue: [], repoPath: "/repo" });
    render(
      <TopActionBar
        onOpenBranchCreate={vi.fn()}
        onOpenMerge={vi.fn()}
        onOpenWorktreeAdd={vi.fn()}
      />
    );
    expect(screen.queryByRole("button", { name: /Apply/ })).not.toBeInTheDocument();
  });
});

describe("Sidebar", () => {
  it("lists worktrees, local branches, M3 placeholder, and queues safe operations", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
    });
    render(<Sidebar />);

    expect(screen.getByText("工作区（Worktrees）")).toBeInTheDocument();
    expect(screen.getByText("本地分支")).toBeInTheDocument();
    expect(screen.getByText("远端 / Stash")).toBeInTheDocument();
    expect(screen.getByText(/远端分支与 Stash 将在 M3 接入/)).toBeInTheDocument();
    expect(screen.getByText("feat/wt")).toBeInTheDocument();
    expect(screen.getByText("feat/a")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("/repo-wt"));
    await waitFor(() =>
      expect(tauriApi.getRepoSnapshot).toHaveBeenCalledWith("/repo", "/repo-wt")
    );

    fireEvent.click(screen.getByRole("button", { name: "切换" }));
    const queued = useJustGitStore.getState().planQueue;
    expect(queued[queued.length - 1].kind).toEqual({
      type: "branchSwitch",
      branch: "feat/a",
    });

    fireEvent.click(screen.getByLabelText("移除 Worktree feat/wt"));
    const afterWorktree = useJustGitStore.getState().planQueue;
    expect(afterWorktree[afterWorktree.length - 1].kind).toEqual({
      type: "worktreeRemove",
      path: "/repo-wt",
      force: false,
    });

    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    const afterDelete = useJustGitStore.getState().planQueue;
    expect(afterDelete[afterDelete.length - 1].kind).toEqual({
      type: "branchDelete",
      branch: "feat/a",
      force: false,
    });

    await new Promise((r) => setTimeout(r, 180));
  });
});
