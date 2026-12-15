import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RemoteStashPanel } from "../components/RemoteStashPanel";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import { emptySnapshot } from "./helpers";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
  saveSettings: vi.fn(),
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
}));

function snapshotWithRemote() {
  const base = emptySnapshot("/repo");
  return {
    ...base,
    remotes: ["origin"],
    remoteBranches: [],
    stashes: [],
    activeStatus: { ...base.activeStatus, branch: "main" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: snapshotWithRemote(),
    settings: DEFAULT_SETTINGS,
  });
});

describe("RemoteStashPanel", () => {
  it("reads the fetch and stash defaults from settings", () => {
    useJustGitStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        global: {
          ...DEFAULT_SETTINGS.global,
          fetchPrune: true,
          stashIncludeUntracked: false,
        },
      },
    });
    render(<RemoteStashPanel />);
    expect(
      screen.getByRole("checkbox", { name: "清理已删除的远端分支" })
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "包含未跟踪文件" })
    ).not.toBeChecked();
  });

  it("uses the push upstream default from settings", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    useJustGitStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        global: { ...DEFAULT_SETTINGS.global, pushSetUpstream: false },
      },
    });
    render(<RemoteStashPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: expect.objectContaining({ type: "push", setUpstream: false }),
        }),
      ])
    );
  });
});
