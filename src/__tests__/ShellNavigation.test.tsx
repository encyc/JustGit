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
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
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
  {
    const storageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => storageMap.clear(),
    });
  }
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
    selectedFile: null,
    focusedBranch: null,
    planSidebarOpen: true,
    settings: {
      version: 1,
      global: { theme: "system", locale: "zh-CN" },
      projects: {},
    },
    snapshot: makeSnapshot("/Users/mac/JustGit"),
    planQueue: [],
    simulation: null,
    simulating: false,
    execution: null,
    errorBanner: null,
    staleWarning: null,
    toast: null,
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
  it("shows breadcrumb and toggles the plan sidebar", () => {
    const onMerge = vi.fn();
    render(
      <TopActionBar
        onOpenBranchCreate={vi.fn()}
        onOpenMerge={onMerge}
        onOpenWorktreeAdd={vi.fn()}
        onOpenProjectSettings={vi.fn()}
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
    expect(useJustGitStore.getState().planSidebarOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /计划 \(0\)/ }));
    expect(useJustGitStore.getState().planSidebarOpen).toBe(true);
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
        onOpenProjectSettings={vi.fn()}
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
        onOpenProjectSettings={vi.fn()}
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
        onOpenProjectSettings={vi.fn()}
      />
    );
    expect(screen.queryByRole("button", { name: /Apply/ })).not.toBeInTheDocument();
  });
});

describe("Sidebar", () => {
  it("focuses branches read-only and expands worktree/diff view semantics", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
      focusedBranch: null,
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

    fireEvent.click(screen.getByText("feat/a"));
    expect(useJustGitStore.getState().focusedBranch).toBe("feat/a");
    expect(useJustGitStore.getState().planQueue).toHaveLength(0);

    fireEvent.click(screen.getByText("feat/a"));
    expect(useJustGitStore.getState().focusedBranch).toBeNull();
  });

  it("collapses and expands sidebar sections and persists to localStorage", () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
    });
    render(<Sidebar />);

    expect(screen.getByText("feat/a")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "折叠 本地分支" })
    );
    expect(screen.queryByText("feat/a")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("justgit:sidebar-collapsed") ?? "{}")).toMatchObject({
      branches: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "展开 本地分支" })
    );
    expect(screen.getByText("feat/a")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /折叠 远端 \/ Stash/ })
    );
    expect(
      screen.queryByText(/远端分支与 Stash 将在 M3 接入/)
    ).not.toBeInTheDocument();
  });

  it("queues worktree removal and branch deletion", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
    });
    render(<Sidebar />);

    fireEvent.click(screen.getByLabelText("移除 Worktree feat/wt"));
    expect(useJustGitStore.getState().planQueue[0].kind).toEqual({
      type: "worktreeRemove",
      path: "/repo-wt",
      force: false,
    });

    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    const queue = useJustGitStore.getState().planQueue;
    expect(queue[queue.length - 1].kind).toEqual({
      type: "branchDelete",
      branch: "feat/a",
      force: false,
    });
    await new Promise((r) => setTimeout(r, 180));
  });

  it("requires confirmation before switching branches and then executes the switch", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      ...readySimulation,
      steps: [
        {
          opId: "op-1",
          status: "ready",
          message: { code: "sim.branchSwitch.ready", params: { branch: "feat/a" } },
          predictedConflicts: [],
          diffSummary: [],
          explanation: {
            title: { code: "cli.branchSwitch.title", params: { branch: "feat/a" } },
            consequence: { code: "cli.branchSwitch.consequence", params: { branch: "feat/a" } },
            reversibility: "safe",
            commands: [],
          },
        },
      ],
    });
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
      focusedBranch: null,
    });
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "切换" }));
    expect(screen.getByText("切换分支？")).toBeInTheDocument();
    expect(
      screen.getByText(/可能影响它们的上下文/)
    ).toBeInTheDocument();
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    expect(useJustGitStore.getState().planQueue).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            kind: { type: "branchSwitch", branch: "feat/a" },
          }),
        ])
      )
    );
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
  });
});
