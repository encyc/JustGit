import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { WorktreePopover } from "../components/WorktreePopover";
import { BranchPopover } from "../components/BranchPopover";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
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
  fetchCommitMessage: vi.fn(),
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

function makeSnapshot(): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [
      {
        path: "/repo",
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
      { name: "main", headOid: "aaa1111", isCurrent: true, checkedOutIn: "/repo" },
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
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
    remotes: [],
    remoteBranches: [],
    stashes: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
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
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  useJustGitStore.setState({
    activeView: "workspace",
    recentProjects: [],
    repoPath: "/repo",
    activeWorktreePath: "/repo",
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
    snapshot: makeSnapshot(),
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

describe("Worktree & Branch popover delete confirmations", () => {
  function openBranchPopover() {
    render(<BranchPopover />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));
  }

  function openWorktreePopover() {
    render(<WorktreePopover />);
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
  }

  it("executes a safe branch delete by default", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    openBranchPopover();

    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    expect(screen.getByText("删除分支 feat/a？")).toBeInTheDocument();
    expect(screen.getByTestId("force-delete-check")).not.toBeChecked();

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
    expect(screen.queryByText("删除分支 feat/a？")).not.toBeInTheDocument();
  });

  it("executes a forced branch delete when the checkbox is ticked", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    openBranchPopover();

    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    fireEvent.click(screen.getByTestId("force-delete-check"));
    fireEvent.click(screen.getByTestId("confirm-delete"));

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "branchDelete",
            branch: "feat/a",
            force: true,
          },
        }),
      ])
    );
  });

  it("cancelling does not run anything and resets the checkbox", () => {
    openBranchPopover();

    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    fireEvent.click(screen.getByTestId("force-delete-check"));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    expect(screen.queryByText("删除分支 feat/a？")).not.toBeInTheDocument();

    // the next dialog starts from the safe default again
    fireEvent.click(screen.getByLabelText("删除分支 feat/a"));
    expect(screen.getByTestId("force-delete-check")).not.toBeChecked();
  });

  it("executes a safe worktree removal by default", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    openWorktreePopover();

    fireEvent.click(screen.getByLabelText("移除 Worktree feat/wt"));
    expect(screen.getByText("移除 Worktree feat/wt？")).toBeInTheDocument();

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
  });

  it("executes a forced worktree removal when the checkbox is ticked", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    openWorktreePopover();

    fireEvent.click(screen.getByLabelText("移除 Worktree feat/wt"));
    fireEvent.click(screen.getByTestId("force-delete-check"));
    fireEvent.click(screen.getByTestId("confirm-delete"));

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "worktreeRemove",
            path: "/repo-wt",
            force: true,
          },
        }),
      ])
    );
  });
});
