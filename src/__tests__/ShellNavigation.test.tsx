import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProjectHub } from "../components/ProjectHub";
import { ProjectTabBar } from "../components/ProjectTabBar";
import { Sidebar } from "../components/Sidebar";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";
import { planOutcome } from "./helpers";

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
  queryCliLogs: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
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
    remotes: ["origin"],
    remoteBranches: [
      { name: "origin/main", remote: "origin", branch: "main", headOid: "aaa1111" },
    ],
    stashes: [
      {
        index: 0,
        refname: "stash@{0}",
        hash: "fff9999",
        message: "WIP on main",
        date: "2026-12-15T09:00:00Z",
      },
    ],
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
  vi.mocked(tauriApi.applyPlan).mockResolvedValue(
    planOutcome(makeSnapshot("/repo"), { sessionId: "s" })
  );
  useJustGitStore.setState({
    activeView: "workspace",
    recentProjects: [],
    openTabs: [],
    repoPath: "/Users/mac/JustGit",
    activeWorktreePath: "/Users/mac/JustGit",
    selectedTarget: { type: "wip" },
    selectedFile: null,
    diffTabs: [],
    focusedBranch: null,
    planSidebarOpen: true,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "system", locale: "zh-CN" },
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
    render(<ProjectTabBar onOpenSettings={() => {}} />);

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

  it("toggles the plan sidebar and applies the queue from the title bar", async () => {
    const op = {
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "branchCreate" as const, name: "feat/x", startPoint: "main" },
    };
    useJustGitStore.setState({
      repoPath: "/repo",
      planQueue: [op],
      simulation: { ...readySimulation, canApply: false },
      planSidebarOpen: true,
    });
    const { unmount } = render(<ProjectTabBar onOpenSettings={() => {}} />);
    expect(screen.getByRole("button", { name: /Apply \(1\)/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /计划 \(1\)/ }));
    expect(useJustGitStore.getState().planSidebarOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /计划 \(1\)/ }));
    expect(useJustGitStore.getState().planSidebarOpen).toBe(true);
    unmount();

    useJustGitStore.setState({
      repoPath: "/repo",
      planQueue: [op],
      simulation: { ...readySimulation, canApply: true },
    });
    render(<ProjectTabBar onOpenSettings={() => {}} />);
    const applyBtn = screen.getByRole("button", { name: /Apply \(1\)/ });
    expect(applyBtn).toBeEnabled();
    fireEvent.click(applyBtn);
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
  });

  it("hides Apply capsule when queue is empty", () => {
    useJustGitStore.setState({ planQueue: [], repoPath: "/repo" });
    render(<ProjectTabBar onOpenSettings={() => {}} />);
    expect(screen.queryByRole("button", { name: /Apply/ })).not.toBeInTheDocument();
  });
});

describe("Sidebar (Source Control)", () => {
  it("shows source control header actions and invokes modal callbacks", () => {
    const onOpenBranchCreate = vi.fn();
    const onOpenMerge = vi.fn();
    const onOpenWorktreeAdd = vi.fn();
    const onOpenProjectSettings = vi.fn();
    render(
      <Sidebar
        onOpenBranchCreate={onOpenBranchCreate}
        onOpenMerge={onOpenMerge}
        onOpenWorktreeAdd={onOpenWorktreeAdd}
        onOpenProjectSettings={onOpenProjectSettings}
      />
    );

    expect(screen.getByText("源代码管理")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "新建分支" }));
    fireEvent.click(screen.getByRole("button", { name: "合并分支" }));
    fireEvent.click(screen.getByRole("button", { name: "新建 Worktree" }));
    fireEvent.click(screen.getByRole("button", { name: "项目设置" }));
    expect(onOpenBranchCreate).toHaveBeenCalled();
    expect(onOpenMerge).toHaveBeenCalled();
    expect(onOpenWorktreeAdd).toHaveBeenCalled();
    expect(onOpenProjectSettings).toHaveBeenCalled();
  });

  it("embeds Changes and Graph and switches worktrees read-only", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
      focusedBranch: null,
    });
    render(<Sidebar />);

    expect(screen.getByText("工作区（Worktrees）")).toBeInTheDocument();
    expect(screen.getByTestId("changes-section")).toBeInTheDocument();
    expect(screen.getByTestId("graph-section")).toBeInTheDocument();
    expect(screen.getByText("本地分支")).toBeInTheDocument();
    const branchesHeader = screen.getByText("本地分支");
    const changesHeader = screen.getByText("更改 (1)");
    expect(
      branchesHeader.compareDocumentPosition(changesHeader) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByText("远端 / Stash")).toBeInTheDocument();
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

    expect(screen.getByRole("button", { name: "Fetch" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Pull" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Push" })).toBeEnabled();
    expect(screen.getByText("origin/main")).toBeInTheDocument();
    expect(screen.getByText(/WIP on main/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "折叠 远端 / Stash" }));
    expect(screen.queryByRole("button", { name: "Fetch" })).not.toBeInTheDocument();
  });

  it("runs remote sync and stash operations through the plan pipeline", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
    });
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "Fetch" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[0][1][0].kind).toEqual({
      type: "fetch",
      remote: "origin",
      prune: false,
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Pull" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(1)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[1][1][0].kind).toEqual({
      type: "pull",
      remote: "origin",
    });

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(2)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[2][1][0].kind).toEqual({
      type: "push",
      remote: "origin",
      branch: "main",
      setUpstream: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Stash 改动" }));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(3)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[3][1][0].kind).toEqual({
      type: "stashPush",
      message: null,
      includeUntracked: true,
    });

    fireEvent.click(screen.getByLabelText("弹出 Stash #0"));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(4)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[4][1][0].kind).toEqual({
      type: "stashPop",
      index: 0,
    });
  });

  it("collapses and expands sidebar sections and persists to localStorage", () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
    });
    render(<Sidebar />);

    expect(screen.getByText("feat/a")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "折叠 本地分支" }));
    expect(screen.queryByText("feat/a")).not.toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem("justgit:sidebar-collapsed") ?? "{}")
    ).toMatchObject({ branches: true });

    fireEvent.click(screen.getByRole("button", { name: "展开 本地分支" }));
    expect(screen.getByText("feat/a")).toBeInTheDocument();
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
    expect(screen.getByText(/可能影响它们的上下文/)).toBeInTheDocument();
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
