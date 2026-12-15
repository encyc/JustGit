import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "../App";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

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
  vi.mocked(tauriApi.getFileDiff).mockResolvedValue("+hello");
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  vi.mocked(tauriApi.getConflicts).mockResolvedValue([]);
  vi.mocked(tauriApi.getCommitFiles).mockResolvedValue([]);
  vi.mocked(tauriApi.getCommitDiff).mockResolvedValue("");
  useJustGitStore.setState({
    activeView: "projects",
    recentProjects: [],
    openTabs: [],
    repoPath: null,
    activeWorktreePath: null,
    snapshot: null,
    planQueue: [],
    simulation: null,
    execution: null,
    cliLogs: [],
    errorBanner: null,
    staleWarning: null,
    toastMessage: null,
    gitVersion: null,
    gitVersionError: null,
    selectedTarget: { type: "wip" },
    inspectorTab: "details",
  });
});

describe("App shell", () => {
  it("renders Project Hub at startup", () => {
    render(<App />);
    expect(screen.getByText("选择你的 Git 项目")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /打开本地仓库文件夹/ })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "项目" })).toBeInTheDocument();
    expect(screen.queryByText("提交图谱")).not.toBeInTheDocument();
  });

  it("renders the 5-zone workspace when a project is active", () => {
    useJustGitStore.setState({
      activeView: "workspace",
      repoPath: "/Users/mac/JustGit",
      activeWorktreePath: "/Users/mac/JustGit",
      snapshot,
      openTabs: [
        {
          path: "/Users/mac/JustGit",
          name: "JustGit",
          lastOpenedAt: "2026-12-15T10:00:00Z",
        },
      ],
      gitVersion: { major: 2, minor: 54, patch: 0, raw: "git version 2.54.0" },
    });
    render(<App />);

    expect(screen.getByTestId("breadcrumb")).toHaveTextContent("JustGit");
    expect(screen.getByText("提交图谱")).toBeInTheDocument();
    expect(screen.getByText("工作区（Worktrees）")).toBeInTheDocument();
    expect(screen.getAllByText("// WIP").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /展开日志/ })).toBeInTheDocument();
    expect(screen.queryByText("选择你的 Git 项目")).not.toBeInTheDocument();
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
    expect(screen.queryByText("提交图谱")).not.toBeInTheDocument();
    expect(await screen.findByText(/所有冲突已解决/)).toBeInTheDocument();
  });

  it("renders toast message", () => {
    useJustGitStore.setState({
      activeView: "projects",
      toastMessage: "已完成：提交变更",
    });
    render(<App />);
    expect(screen.getByTestId("toast")).toHaveTextContent("已完成：提交变更");
  });
});
