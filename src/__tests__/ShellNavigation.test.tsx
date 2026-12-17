import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ProjectHub } from "../components/ProjectHub";
import { ProjectSwitcher } from "../components/ProjectSwitcher";
import { Sidebar } from "../components/Sidebar";
import { TopContextBar } from "../components/TopContextBar";
import { WorktreePopover } from "../components/WorktreePopover";
import { BranchPopover } from "../components/BranchPopover";
import { RemoteStashPanel } from "../components/RemoteStashPanel";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";
import { planOutcome } from "./helpers";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  initRepository: vi.fn(),
  cloneRepository: vi.fn(),
  searchCommits: vi.fn(),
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

  it("initializes a new repository in the picked folder and opens it", async () => {
    vi.mocked(tauriApi.pickRepositoryFolder).mockResolvedValue("/fresh");
    vi.mocked(tauriApi.initRepository).mockResolvedValue(makeSnapshot("/fresh"));
    render(<ProjectHub />);

    fireEvent.click(screen.getByRole("button", { name: /初始化新仓库/ }));

    await waitFor(() =>
      expect(tauriApi.initRepository).toHaveBeenCalledWith("/fresh")
    );
    // the folder picker asks where to init, not for an existing repository
    expect(tauriApi.pickRepositoryFolder).toHaveBeenCalledWith(
      "选择初始化新仓库的位置"
    );
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/fresh")
    );
    expect(useJustGitStore.getState().activeView).toBe("workspace");
  });

  it("clones a repository from a URL into the picked folder", async () => {
    vi.mocked(tauriApi.cloneRepository).mockResolvedValue(makeSnapshot("/cloned/repo"));
    render(<ProjectHub />);

    fireEvent.click(screen.getByRole("button", { name: /克隆仓库/ }));
    fireEvent.change(screen.getByTestId("clone-url"), {
      target: { value: "https://github.com/user/repo.git" },
    });
    // no location yet: the submit stays disabled
    expect(screen.getByTestId("clone-submit")).toBeDisabled();

    vi.mocked(tauriApi.pickRepositoryFolder).mockResolvedValue("/cloned");
    fireEvent.click(screen.getByRole("button", { name: /选择位置/ }));
    await waitFor(() =>
      expect(screen.getByTestId("clone-submit")).toBeEnabled()
    );
    fireEvent.click(screen.getByTestId("clone-submit"));

    await waitFor(() =>
      expect(tauriApi.cloneRepository).toHaveBeenCalledWith(
        "https://github.com/user/repo.git",
        "/cloned"
      )
    );
    // the cloned snapshot is opened like any repository
    await waitFor(() =>
      expect(useJustGitStore.getState().activeView).toBe("workspace")
    );
  });

  it("shows an error banner when initializing fails", async () => {
    vi.mocked(tauriApi.pickRepositoryFolder).mockResolvedValue("/fresh");
    vi.mocked(tauriApi.initRepository).mockRejectedValue({
      code: "git_command_failed",
    });
    render(<ProjectHub />);

    fireEvent.click(screen.getByRole("button", { name: /初始化新仓库/ }));

    await waitFor(() =>
      expect(useJustGitStore.getState().errorBanner).toContain("初始化仓库失败")
    );
    expect(tauriApi.openRepository).not.toHaveBeenCalled();
  });
});

describe("ProjectSwitcher", () => {
  const recents = [
    {
      path: "/Users/mac/JustGit",
      name: "JustGit",
      lastOpenedAt: "2026-12-16T10:00:00Z",
    },
    { path: "/repoB", name: "repoB", lastOpenedAt: "2026-12-15T10:00:00Z" },
  ];

  it("names the current project and switches to a recent one from the menu", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      recentProjects: recents,
    });
    render(<ProjectSwitcher />);

    const trigger = screen.getByRole("button", { name: "JustGit", expanded: false });
    fireEvent.click(trigger);

    const menu = screen.getByRole("menu", { name: "切换项目" });
    expect(
      within(menu).getByRole("menuitemradio", { name: /JustGit/ })
    ).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByText("/repoB")).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /repoB/ }));
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/repoB")
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "repoB" })).toHaveAttribute(
        "aria-expanded",
        "false"
      )
    );
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the folder picker, browses to all projects, and closes on Escape or outside click", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      recentProjects: recents,
      errorBanner: null,
    });
    vi.mocked(tauriApi.pickRepositoryFolder).mockResolvedValue("/picked");
    render(<ProjectSwitcher />);
    const trigger = screen.getByRole("button", { name: "JustGit" });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "打开其他项目…" }));
    await waitFor(() =>
      expect(tauriApi.openRepository).toHaveBeenCalledWith("/picked")
    );
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "所有项目…" }));
    expect(useJustGitStore.getState().activeView).toBe("projects");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("surfaces a failed folder picker as an error banner", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      recentProjects: recents,
      errorBanner: null,
    });
    vi.mocked(tauriApi.pickRepositoryFolder).mockRejectedValue("no dialog");
    render(<ProjectSwitcher />);

    fireEvent.click(screen.getByRole("button", { name: "JustGit" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "打开其他项目…" }));

    await waitFor(() =>
      expect(useJustGitStore.getState().errorBanner).toContain("no dialog")
    );
    expect(tauriApi.openRepository).not.toHaveBeenCalled();
  });
});

describe("TopContextBar & Sidebar (Source Control)", () => {
  it("shows the current project plus header actions and invokes modal callbacks", () => {
    const onOpenBranchCreate = vi.fn();
    const onOpenMerge = vi.fn();
    const onOpenCherryPick = vi.fn();
    const onOpenWorktreeAdd = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <TopContextBar
        onOpenBranchCreate={onOpenBranchCreate}
        onOpenMerge={onOpenMerge}
        onOpenCherryPick={onOpenCherryPick}
        onOpenWorktreeAdd={onOpenWorktreeAdd}
        onOpenSettings={onOpenSettings}
      />
    );

    expect(screen.getByTestId("project-switcher")).toHaveTextContent(
      "JustGit"
    );
    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "新建分支" }));
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "新建 Worktree" }));
    fireEvent.click(screen.getByRole("button", { name: "合并分支" }));
    fireEvent.click(screen.getByRole("button", { name: "Cherry-pick 提交" }));
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(onOpenBranchCreate).toHaveBeenCalled();
    expect(onOpenMerge).toHaveBeenCalled();
    expect(onOpenCherryPick).toHaveBeenCalled();
    expect(onOpenWorktreeAdd).toHaveBeenCalled();
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it("keeps Changes and Graph docked in Sidebar and switches worktrees from the top popover", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
      focusedBranch: null,
    });
    render(
      <>
        <TopContextBar />
        <Sidebar />
      </>
    );

    expect(screen.getByTestId("sidebar-changes-pane")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-graph-pane")).toBeInTheDocument();
    expect(screen.getByTestId("changes-section")).toBeInTheDocument();
    expect(screen.getByTestId("graph-section")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    expect(screen.getByText("工作区（Worktrees）")).toBeInTheDocument();
    expect(screen.getByText("feat/wt")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("/repo-wt"));
    await waitFor(() =>
      expect(tauriApi.getRepoSnapshot).toHaveBeenCalledWith("/repo", "/repo-wt")
    );

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    expect(screen.getByText("本地分支")).toBeInTheDocument();
    expect(screen.getByText("feat/a")).toBeInTheDocument();
    fireEvent.click(screen.getByText("feat/a"));
    expect(useJustGitStore.getState().focusedBranch).toBe("feat/a");
    expect(useJustGitStore.getState().planQueue).toHaveLength(0);

    fireEvent.click(within(screen.getByTestId("branch-list")).getByText("feat/a"));
    expect(useJustGitStore.getState().focusedBranch).toBeNull();

    fireEvent.click(screen.getByTestId("remote-popover-trigger"));
    const remotePopover = screen.getByTestId("remote-popover");
    expect(within(remotePopover).getByRole("button", { name: "Fetch" })).toBeEnabled();
    expect(within(remotePopover).getByRole("button", { name: "Pull" })).toBeEnabled();
    expect(within(remotePopover).getByRole("button", { name: "Push" })).toBeEnabled();
    expect(within(remotePopover).getByText("origin/main")).toBeInTheDocument();
    expect(within(remotePopover).getByText(/WIP on main/)).toBeInTheDocument();
  });

  it("runs remote sync and stash operations through the plan pipeline", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
    });
    render(<RemoteStashPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Fetch" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[0][1][0].kind).toEqual({
      type: "fetch",
      remote: "origin",
      prune: false,
      tags: false,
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
      mode: "merge",
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Push" })).toBeEnabled()
    );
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

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Push" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "Stash 改动" }));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(3)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[3][1][0].kind).toEqual({
      type: "stashPush",
      message: null,
      includeUntracked: true,
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Push" })).toBeEnabled()
    );
    fireEvent.click(screen.getByLabelText("弹出 Stash #0"));
    await waitFor(() =>
      expect(vi.mocked(tauriApi.simulatePlan).mock.calls.length).toBeGreaterThan(4)
    );
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[4][1][0].kind).toEqual({
      type: "stashPop",
      index: 0,
    });
  });

  it("executes worktree removal and branch deletion after their confirmation dialog", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot("/repo"),
      planQueue: [],
    });
    render(
      <>
        <WorktreePopover />
        <BranchPopover />
      </>
    );
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));

    fireEvent.click(screen.getByLabelText("移除 Worktree feat/wt"));
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("confirm-delete"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "worktreeRemove",
            path: "/repo-wt",
            force: false,
          },
        }),
      ])
    );

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    fireEvent.click(screen.getByTestId("confirm-delete"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "branchDelete",
            branch: "feat/a",
            force: false,
          },
        }),
      ])
    );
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
    render(<BranchPopover />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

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

describe("Worktree & Branch popover lists", () => {
  function snapshotWithTimes(): RepoSnapshot {
    const snapshot = makeSnapshot("/repo");
    snapshot.worktrees = [
      {
        path: "/repo-wt-old",
        headOid: "a1111111",
        branch: "feat/old",
        isMain: false,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
        committedAt: 1_000,
      },
      {
        path: "/repo",
        headOid: "a2222222",
        branch: "main",
        isMain: true,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
        committedAt: 500,
      },
      {
        path: "/repo-wt-new",
        headOid: "a3333333",
        branch: "feat/new",
        isMain: false,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
        committedAt: 3_000,
      },
    ];
    snapshot.branches = [
      { name: "feat/old", headOid: "b1111111", isCurrent: false, committedAt: 1_000 },
      {
        name: "main",
        headOid: "b2222222",
        isCurrent: true,
        checkedOutIn: "/repo",
        committedAt: 500,
      },
      { name: "feat/new", headOid: "b3333333", isCurrent: false, committedAt: 3_000 },
      { name: "feat/undated", headOid: "b4444444", isCurrent: false },
    ];
    return snapshot;
  }

  function renderPopovers() {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: snapshotWithTimes(),
      planQueue: [],
      focusedBranch: null,
    });
    render(
      <>
        <WorktreePopover />
        <BranchPopover />
      </>
    );
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    fireEvent.click(screen.getByTestId("context-branch-trigger"));
  }

  it("puts main first and orders the rest by recency", () => {
    renderPopovers();

    const worktreeOrder = within(screen.getByTestId("worktree-list"))
      .getAllByTestId("worktree-row")
      .map((row) => row.getAttribute("data-path"));
    expect(worktreeOrder).toEqual([
      "/repo",
      "/repo-wt-new",
      "/repo-wt-old",
    ]);

    const branchOrder = within(screen.getByTestId("branch-list"))
      .getAllByTestId("branch-row")
      .map((row) => row.getAttribute("data-branch"));
    expect(branchOrder).toEqual([
      "main",
      "feat/new",
      "feat/old",
      "feat/undated",
    ]);
  });

  it("searches worktrees and branches independently and clears the query", () => {
    renderPopovers();

    const wtSearch = screen.getByTestId("worktree-search");
    fireEvent.change(wtSearch, { target: { value: "wt-old" } });
    expect(
      within(screen.getByTestId("worktree-list")).getAllByTestId("worktree-row")
    ).toHaveLength(1);

    fireEvent.change(wtSearch, { target: { value: "nope" } });
    expect(screen.getByText("没有匹配的 worktree")).toBeInTheDocument();

    const branchSearch = screen.getByTestId("sidebar-search");
    fireEvent.change(branchSearch, { target: { value: "FEAT/NEW" } });
    expect(
      within(screen.getByTestId("branch-list"))
        .getAllByTestId("branch-row")
        .map((row) => row.getAttribute("data-branch"))
    ).toEqual(["feat/new"]);

    fireEvent.change(branchSearch, { target: { value: "nope" } });
    expect(screen.getByText("没有匹配的分支")).toBeInTheDocument();

    const clearButtons = screen.getAllByRole("button", { name: "清空搜索" });
    clearButtons.forEach((btn) => fireEvent.click(btn));
    expect(wtSearch).toHaveValue("");
    expect(branchSearch).toHaveValue("");
    expect(
      within(screen.getByTestId("worktree-list")).getAllByTestId("worktree-row")
    ).toHaveLength(3);
  });
});
