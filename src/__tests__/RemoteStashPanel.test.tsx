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
  fetchCommitMessage: vi.fn(),
  fetchStashDiff: vi.fn(),
  searchCommits: vi.fn(),
  cloneRepository: vi.fn(),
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

  it("previews a stash diff before applying, and collapses it again", async () => {
    const base = snapshotWithRemote();
    useJustGitStore.setState({
      snapshot: {
        ...base,
        stashes: [
          {
            index: 0,
            refname: "stash@{0}",
            hash: "fff9999",
            message: "WIP on main",
            date: "2026-12-15T09:00:00Z",
          },
        ],
      },
    });
    vi.mocked(tauriApi.fetchStashDiff).mockResolvedValue(
      "diff --git a/a.ts b/a.ts\nindex 111..222 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n old\n+added line\n"
    );

    render(<RemoteStashPanel />);
    expect(screen.queryByTestId("stash-diff-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("查看 Stash #0 的改动"));

    const panel = await screen.findByTestId("stash-diff-panel");
    await waitFor(() => expect(screen.getByText("added line")).toBeInTheDocument());
    expect(tauriApi.fetchStashDiff).toHaveBeenCalledWith("/repo", 0);
    expect(panel).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("收起 Stash #0 的改动"));
    expect(screen.queryByTestId("stash-diff-panel")).not.toBeInTheDocument();
  });

  it("says when a stash carries no diff instead of rendering an empty box", async () => {
    const base = snapshotWithRemote();
    useJustGitStore.setState({
      snapshot: {
        ...base,
        stashes: [
          {
            index: 1,
            refname: "stash@{1}",
            hash: "eee8888",
            message: "empty-ish",
            date: "2026-12-15T09:00:00Z",
          },
        ],
      },
    });
    vi.mocked(tauriApi.fetchStashDiff).mockResolvedValue("  \n");

    render(<RemoteStashPanel />);
    fireEvent.click(screen.getByLabelText("查看 Stash #1 的改动"));

    await waitFor(() =>
      expect(screen.getByText("这个 Stash 没有可显示的差异。")).toBeInTheDocument()
    );
  });

  it("sends the ff-only flag on pull and toggles it locally", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: true,
    });
    render(<RemoteStashPanel />);

    // defaults to merge
    fireEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [expect.objectContaining({ kind: expect.objectContaining({ type: "pull", mode: "merge" }) })]
      )
    );

    fireEvent.change(screen.getByTestId("pull-mode-select"), {
      target: { value: "ffOnly" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [expect.objectContaining({ kind: expect.objectContaining({ type: "pull", mode: "ffOnly" }) })]
      )
    );

    fireEvent.change(screen.getByTestId("pull-mode-select"), {
      target: { value: "rebase" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [expect.objectContaining({ kind: expect.objectContaining({ type: "pull", mode: "rebase" }) })]
      )
    );
  });

  it("confirms before executing a remote branch deletion", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    const base = snapshotWithRemote();
    useJustGitStore.setState({
      snapshot: {
        ...base,
        remoteBranches: [
          { name: "origin/feat", remote: "origin", branch: "feat", headOid: "aaa1111" },
        ],
      },
    });
    render(<RemoteStashPanel />);

    // right-click the remote branch row and pick the delete entry
    fireEvent.contextMenu(screen.getByText("origin/feat"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "删除远端分支…" })
    );
    expect(screen.getByText("删除远端分支 feat？")).toBeInTheDocument();
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("confirm-remote-delete"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "remoteBranchDelete",
            remote: "origin",
            branch: "feat",
          },
        }),
      ])
    );
  });

  it("queues a fetch --all with the tags flag without picking a remote", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    render(<RemoteStashPanel />);

    fireEvent.click(screen.getByRole("checkbox", { name: "包含 Tags" }));
    fireEvent.click(screen.getByTestId("fetch-all"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: { type: "fetch", remote: null, prune: false, tags: true },
        }),
      ])
    );
  });

  it("confirms before executing a stash clear", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: false,
    });
    const base = snapshotWithRemote();
    useJustGitStore.setState({
      snapshot: {
        ...base,
        stashes: [
          {
            index: 0,
            refname: "stash@{0}",
            hash: "fff9999",
            message: "WIP on main",
            date: "2026-12-15T09:00:00Z",
          },
        ],
      },
    });
    render(<RemoteStashPanel />);

    fireEvent.click(screen.getByTestId("stash-clear"));
    expect(screen.getByText("清空全部储藏？")).toBeInTheDocument();
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("confirm-stash-clear"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({ kind: { type: "stashClear" } }),
      ])
    );
  });

  it("opens the branch-from-stash modal through the callback", () => {
    const onOpenStashBranch = vi.fn();
    const base = snapshotWithRemote();
    useJustGitStore.setState({
      snapshot: {
        ...base,
        stashes: [
          {
            index: 2,
            refname: "stash@{2}",
            hash: "ddd3333",
            message: "WIP on main",
            date: "2026-12-15T09:00:00Z",
          },
        ],
      },
    });
    render(<RemoteStashPanel onOpenStashBranch={onOpenStashBranch} />);

    fireEvent.contextMenu(screen.getByText("stash@{2}: WIP on main"));
    fireEvent.click(screen.getByRole("menuitem", { name: "从储藏创建分支…" }));
    expect(onOpenStashBranch).toHaveBeenCalledWith(2);
  });
});
