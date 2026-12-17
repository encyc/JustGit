import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App";
import {
  useJustGitStore,
  DEFAULT_SETTINGS,
  defaultPaneWidths,
} from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import * as prApi from "../api/provider";
import { usePrStore } from "../store/usePrStore";
import { prSummary } from "./helpers";
import type { RepoSnapshot } from "../types/git";

vi.mock("../api/provider", () => ({
  repoInfo: vi.fn(),
  prList: vi.fn(),
  prForBranch: vi.fn(),
  prView: vi.fn(),
  prDiff: vi.fn(),
  prPrefill: vi.fn(),
  prCreate: vi.fn(),
  prComment: vi.fn(),
  prResolveThread: vi.fn(),
  prReview: vi.fn(),
  prMerge: vi.fn(),
  prClose: vi.fn(),
  prReopen: vi.fn(),
  prReady: vi.fn(),
  providerCredentials: vi.fn().mockResolvedValue([]),
  providerSaveToken: vi.fn(),
  providerClearToken: vi.fn(),
  providerTestToken: vi.fn(),
}));

vi.mock("../api/github", () => ({
  ghStatus: vi.fn(),
  ghAuthStatus: vi.fn(),
  ghAuthLogin: vi.fn(),
  ghAuthCancel: vi.fn(),
  ghAuthLogout: vi.fn(),
  ghAuthSwitch: vi.fn(),
  onGhAuthCode: vi.fn(),
  openExternal: vi.fn(),
  ghRepoInfo: vi.fn(),
  ghPrList: vi.fn(),
  ghPrForBranch: vi.fn(),
  ghPrView: vi.fn(),
  ghPrDiff: vi.fn(),
  ghPrPrefill: vi.fn(),
  ghPrCreate: vi.fn(),
  ghPrComment: vi.fn(),
  ghPrResolveThread: vi.fn(),
  ghPrReview: vi.fn(),
  ghPrMerge: vi.fn(),
  ghPrClose: vi.fn(),
  ghPrReopen: vi.fn(),
  ghPrReady: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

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

const snapshot: RepoSnapshot = {
  repoPath: "/Users/mac/JustGit",
  commonDir: "/Users/mac/JustGit/.git",
  worktrees: [
    {
      path: "/Users/mac/JustGit",
      headOid: "aaa1111",
      branch: "main",
      isMain: true,
      isBare: false,
      isDirty: true,
      dirtyCount: 1,
    },
  ],
  branches: [
    {
      name: "main",
      headOid: "aaa1111",
      isCurrent: true,
      checkedOutIn: "/Users/mac/JustGit",
    },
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.checkGitVersion).mockResolvedValue({
    major: 2,
    minor: 54,
    patch: 0,
    raw: "git version 2.54.0",
  });
  vi.mocked(tauriApi.fetchDiff).mockResolvedValue("+hello");
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  usePrStore.getState().reset();
  vi.mocked(prApi.repoInfo).mockRejectedValue({ code: "gh_not_github_repo" });
  vi.mocked(prApi.prForBranch).mockResolvedValue(null);
  vi.mocked(tauriApi.getConflicts).mockResolvedValue([]);
  vi.mocked(tauriApi.fetchCommitFiles).mockResolvedValue([]);
  vi.mocked(tauriApi.getSettings).mockImplementation(async () => {
    await Promise.resolve();
    return useJustGitStore.getState().settings;
  });
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: 1440,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  try {
    localStorage.clear();
  } catch {
    // ignore
  }
  useJustGitStore.setState({
    activeView: "projects",
    recentProjects: [],
    repoPath: null,
    activeWorktreePath: null,
    snapshot: null,
    planQueue: [],
    simulation: null,
    execution: null,
    cliLogs: [],
    errorBanner: null,
    staleWarning: null,
    toast: null,
    gitVersion: null,
    gitVersionError: null,
    selectedTarget: { type: "wip" },
    selectedFile: null,
    focusedBranch: null,
    sidebarOpen: true,
    planSidebarOpen: true,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "light", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("App shell", () => {
  it("renders Project Hub at startup", () => {
    render(<App />);
    expect(screen.getByText("选择你的 Git 项目")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /打开本地仓库文件夹/ })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "设置" })).toBeInTheDocument();
    expect(screen.queryByTestId("project-switcher")).not.toBeInTheDocument();
    expect(screen.queryByTestId("diff-viewer")).not.toBeInTheDocument();
  });

  it("renders the workspace with top context bar, graph, diff, and plan sidebar without CLI drawer", () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      gitVersion: { major: 2, minor: 54, patch: 0, raw: "git version 2.54.0" },
    });
    render(<App />);

    expect(screen.getByTestId("top-context-bar")).toBeInTheDocument();
    expect(screen.getByTestId("source-control-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("project-switcher")).toHaveTextContent(
      "JustGit"
    );
    expect(screen.queryByTestId("status-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("changes-section")).toBeInTheDocument();
    expect(screen.getByText("更改 (1)")).toBeInTheDocument();
    expect(screen.getByText("图谱 (1)")).toBeInTheDocument();
    expect(screen.getByTestId("diff-viewer")).toBeInTheDocument();
    expect(screen.getByText("Diff 查看器")).toBeInTheDocument();
    expect(screen.getByTestId("plan-sidebar")).toBeInTheDocument();
    expect(screen.getByText("操作计划队列")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /展开日志/ })).not.toBeInTheDocument();
    expect(screen.queryByText("选择你的 Git 项目")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    expect(screen.getByTestId("worktree-popover")).toBeInTheDocument();
    expect(screen.getByText("工作区（Worktrees）")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    expect(screen.getByTestId("branch-popover")).toBeInTheDocument();
    expect(screen.getByText("本地分支")).toBeInTheDocument();
  });

  it("replaces center+inspector with full-width conflict resolver on conflictPaused", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      execution: {
        sessionId: "s1",
        state: "conflictPaused",
        currentIndex: 0,
        totalSteps: 2,
        activeWorktree: "/Users/mac/JustGit",
        conflictedFiles: ["a.ts"],
        warnings: [],
      },
    });
    render(<App />);

    expect(
      screen.getByText("三方冲突解决（Conflict Resolution）")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("diff-viewer")).not.toBeInTheDocument();
    expect(await screen.findByText(/所有冲突已解决/)).toBeInTheDocument();
  });

  it("renders structured toast messages via the i18n dictionary", () => {
    useJustGitStore.setState({
      activeView: "projects",
      toast: { code: "app.toast.completed" },
    });
    render(<App />);
    expect(screen.getByTestId("toast")).toHaveTextContent("操作已成功执行");
  });

  it("switches theme and locale from the settings modal", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.getByTestId("settings-modal")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "English" }));
    await waitFor(() =>
      expect(screen.getByText("Choose your Git project")).toBeInTheDocument()
    );
    await waitFor(() => expect(document.documentElement.lang).toBe("en-US"));

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe("dark")
    );
    expect(tauriApi.saveSettings).toHaveBeenLastCalledWith({
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "dark", locale: "en-US" },
      projects: {},
    });
  });

  it("collapses the left sidebar from the tab row, keeping the project switcher in reach", () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      sidebarOpen: true,
    });
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "收起左侧栏" }));
    expect(
      screen.queryByTestId("source-control-sidebar")
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("project-switcher")).toHaveTextContent(
      "JustGit"
    );
    expect(screen.getByTestId("diff-viewer")).toBeInTheDocument();
    expect(useJustGitStore.getState().sidebarOpen).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "展开左侧栏" }));
    expect(screen.getByTestId("source-control-sidebar")).toBeInTheDocument();
    expect(screen.getAllByTestId("project-switcher")).toHaveLength(1);
    expect(useJustGitStore.getState().sidebarOpen).toBe(true);
  });

  it("sizes both sidebars from the remembered widths and exposes their edges", () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      paneWidths: { ...defaultPaneWidths(), sidebar: 420, plan: 280 },
    });
    render(<App />);

    expect(screen.getByTestId("source-control-sidebar").parentElement).toHaveStyle(
      { width: "420px" }
    );
    expect(screen.getByTestId("plan-sidebar").parentElement).toHaveStyle({
      width: "280px",
    });
    expect(
      screen.getByRole("separator", { name: /拖动调整左侧栏宽度/ })
    ).toHaveAttribute("data-testid", "resize-sidebar");
    expect(
      screen.getByRole("separator", { name: /拖动调整计划侧栏宽度/ })
    ).toHaveAttribute("data-testid", "resize-plan");
  });

  it("toggles the plan sidebar from the workspace tab row", () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      planQueue: [
        {
          id: "op-1",
          worktreePath: "/Users/mac/JustGit",
          kind: { type: "branchCreate", name: "feat/x", startPoint: "main" },
        },
      ],
      planSidebarOpen: true,
    });
    render(<App />);

    const toggle = screen.getByRole("button", { name: "计划 (1)" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(useJustGitStore.getState().planSidebarOpen).toBe(false);
    expect(screen.queryByTestId("plan-sidebar")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(useJustGitStore.getState().planSidebarOpen).toBe(true);
    expect(screen.getByTestId("plan-sidebar")).toBeInTheDocument();
  });

  it("opens settings from the sidebar gear and saves a validated worktree root", async () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
    });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.getByTestId("settings-modal")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("settings-tab-project.worktree"));
    expect(screen.getByTestId("settings-pane")).toHaveTextContent("Worktree");
    expect(screen.getByText("Worktree 默认目录")).toBeInTheDocument();

    const input = screen.getByPlaceholderText(".worktrees");
    fireEvent.change(input, { target: { value: "../outside" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(
      screen.getByText("请输入仓库内的相对路径（不能是绝对路径或包含 ..）。")
    ).toBeInTheDocument();
    expect(tauriApi.saveSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ".agents/worktree" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(tauriApi.saveSettings).toHaveBeenCalledWith({
        version: 1,
        global: { ...DEFAULT_SETTINGS.global, theme: "light", locale: "zh-CN" },
        projects: {
          "/Users/mac/JustGit/.git": { worktreeRoot: ".agents/worktree" },
        },
      })
    );
  });

  it("shows the current branch PR summary in the status bar", async () => {
    vi.mocked(prApi.prForBranch).mockResolvedValue(prSummary({ number: 12 }));
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
    });
    render(<App />);
    await waitFor(() =>
      expect(screen.getByTestId("pr-popover-trigger")).toHaveTextContent("#12")
    );
  });
});
