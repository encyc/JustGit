import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { BranchPopover } from "../components/BranchPopover";
import { ChangesSection } from "../components/ChangesSection";
import { GitGraph } from "../components/GitGraph";
import { RemoteStashPanel } from "../components/RemoteStashPanel";
import { TagsSection } from "../components/TagsSection";
import { WorktreePopover } from "../components/WorktreePopover";
import { DEFAULT_SETTINGS, useJustGitStore } from "../store/useJustGitStore";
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
  restoreFileFromCommit: vi.fn(async () => undefined),
  revertFileInCommit: vi.fn(async () => undefined),
  revealInFinder: vi.fn(async () => undefined),
  searchCommits: vi.fn(),
  cloneRepository: vi.fn(),
  listTags: vi.fn(),
  fetchFileHistory: vi.fn(),
  fetchBlame: vi.fn(),
  fetchReflog: vi.fn(),
  compareRefs: vi.fn(),
  fetchCompareFileDiff: vi.fn(),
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
        isDirty: false,
        dirtyCount: 0,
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
      files: [
        {
          path: "src/a.ts",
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
      {
        name: "origin/main",
        remote: "origin",
        branch: "main",
        headOid: "aaa1111",
      },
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
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue(planOutcome(makeSnapshot(), { sessionId: "s" }));
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(makeSnapshot());
  vi.mocked(tauriApi.fetchCommitFiles).mockResolvedValue([]);
  vi.mocked(tauriApi.fetchDiff).mockResolvedValue("");
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: makeSnapshot(),
    selectedTarget: { type: "wip" },
    selectedFile: null,
    execution: null,
    errorBanner: null,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "system", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("Right-click context menus", () => {
  it("opens branch menu with merge, worktree, and delete actions", async () => {
    const onOpenMerge = vi.fn();
    const onOpenWorktreeAdd = vi.fn();
    const onOpenBranchCreate = vi.fn();
    render(
      <BranchPopover
        onOpenMerge={onOpenMerge}
        onOpenWorktreeAdd={onOpenWorktreeAdd}
        onOpenBranchCreate={onOpenBranchCreate}
      />,
    );
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

    fireEvent.contextMenu(screen.getByText("feat/a"), {
      clientX: 100,
      clientY: 120,
    });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "聚焦查看此分支" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "切换到此分支…" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "合并此分支到 main…" }));
    expect(onOpenMerge).toHaveBeenCalledWith("feat/a", "main");

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "从此分支新建分支…" }));
    expect(onOpenBranchCreate).toHaveBeenCalledWith("feat/a");

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "新建 Worktree 使用此分支…" }));
    expect(onOpenWorktreeAdd).toHaveBeenCalledWith("feat/a");

    fireEvent.click(screen.getByTestId("context-branch-trigger"));
    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "删除分支…" }));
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
      ]),
    );
  });

  it("opens worktree menu with switch, merge target, and remove actions", async () => {
    const onOpenMerge = vi.fn();
    const onOpenWorktreeMove = vi.fn();
    render(<WorktreePopover onOpenMerge={onOpenMerge} onOpenWorktreeMove={onOpenWorktreeMove} />);
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));

    const row = screen.getByTitle("/repo-wt");
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "切换查看此 Worktree" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "合并分支到 feat/wt…" }));
    expect(onOpenMerge).toHaveBeenCalledWith(undefined, "feat/wt");

    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    fireEvent.contextMenu(screen.getByTitle("/repo-wt"));
    fireEvent.click(screen.getByRole("menuitem", { name: "移除此 Worktree…" }));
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
      ]),
    );

    fireEvent.contextMenu(within(screen.getByTestId("worktree-list")).getByTitle("/repo"));
    expect(screen.getByRole("menuitem", { name: "移除此 Worktree…" })).toBeDisabled();

    // lock and move ride the same menu; locking queues the exact op
    fireEvent.contextMenu(screen.getByTitle("/repo-wt"));
    fireEvent.click(screen.getByRole("menuitem", { name: "锁定" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: { type: "worktreeLock", path: "/repo-wt", locked: true },
        }),
      ]),
    );

    // the lock selection closes the popover; reopen it for the move entry
    fireEvent.click(screen.getByTestId("context-worktree-trigger"));
    fireEvent.contextMenu(screen.getByTitle("/repo-wt"));
    fireEvent.click(screen.getByRole("menuitem", { name: "移动 Worktree…" }));
    expect(onOpenWorktreeMove).toHaveBeenCalledWith("/repo-wt");
  });

  it("opens commit menu and starts a branch from the commit", () => {
    const onOpenBranchCreate = vi.fn();
    render(<GitGraph onOpenBranchCreate={onOpenBranchCreate} />);

    fireEvent.contextMenu(screen.getByText("init repo"));
    expect(screen.getByRole("menuitem", { name: "查看修改文件" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "从此提交新建分支…" }));
    expect(onOpenBranchCreate).toHaveBeenCalledWith("aaa1111");
  });

  it("opens commit menu and starts a cherry-pick with the clicked commit", () => {
    const onOpenCherryPick = vi.fn();
    render(<GitGraph onOpenCherryPick={onOpenCherryPick} />);

    fireEvent.contextMenu(screen.getByText("init repo"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cherry-pick 此提交…" }));
    expect(onOpenCherryPick).toHaveBeenCalledWith(["aaa1111"]);
  });

  it("asks before executing a revert from the commit menu and opens the reset modal", async () => {
    const onOpenReset = vi.fn();
    render(<GitGraph onOpenReset={onOpenReset} />);

    fireEvent.contextMenu(screen.getByText("init repo"));
    fireEvent.click(screen.getByRole("menuitem", { name: "回滚此提交" }));
    const confirm = screen.getByTestId("action-confirm");
    expect(confirm).toHaveTextContent("回滚提交 aaa1111？");
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "回滚提交" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "revert",
            commits: ["aaa1111"],
          },
        }),
      ]),
    );

    fireEvent.contextMenu(screen.getByText("init repo"));
    fireEvent.click(screen.getByRole("menuitem", { name: "把分支重置到此提交…" }));
    expect(onOpenReset).toHaveBeenCalledWith("aaa1111");
  });

  it("asks before detaching HEAD from a commit menu", async () => {
    render(<GitGraph />);

    fireEvent.contextMenu(screen.getByText("init repo"));
    fireEvent.click(screen.getByRole("menuitem", { name: "检出此提交（游离 HEAD）" }));
    const confirm = screen.getByTestId("action-confirm");
    expect(confirm).toHaveTextContent("检出提交 aaa1111？");
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "检出提交" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: { type: "checkoutCommit", hash: "aaa1111" },
        }),
      ]),
    );
  });

  it("opens the branch menu rename action", () => {
    const onOpenBranchRename = vi.fn();
    render(<BranchPopover onOpenBranchRename={onOpenBranchRename} />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "重命名分支…" }));
    expect(onOpenBranchRename).toHaveBeenCalledWith("feat/a");
  });

  it("opens the branch menu upstream action", () => {
    const onOpenSetUpstream = vi.fn();
    render(<BranchPopover onOpenSetUpstream={onOpenSetUpstream} />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "设置上游分支…" }));
    expect(onOpenSetUpstream).toHaveBeenCalledWith("feat/a");
  });

  it("lists search results and selects one like a graph row", async () => {
    vi.mocked(tauriApi.searchCommits).mockResolvedValue([
      {
        hash: "ccc3333",
        shortHash: "ccc3333",
        parents: ["aaa1111"],
        message: "login flow",
        author: "dev",
        date: "2026-12-17T00:00:00Z",
        refs: [],
      },
    ]);
    render(<GitGraph />);

    fireEvent.change(screen.getByTestId("graph-search"), {
      target: { value: "login" },
    });

    const row = await screen.findByText("login flow");
    fireEvent.click(row);
    expect(useJustGitStore.getState().selectedTarget).toEqual({
      type: "commit",
      hash: "ccc3333",
    });
    expect(tauriApi.searchCommits).toHaveBeenCalledWith("/repo", "login", 50, 0);
  });

  it("asks before rebasing from the branch menu onto the clicked branch", async () => {
    render(<BranchPopover />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "把 main 变基到此分支" }));
    const confirm = screen.getByTestId("action-confirm");
    expect(confirm).toHaveTextContent("把 main 变基到 feat/a？");
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "开始变基" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({ kind: { type: "rebase", upstream: "feat/a" } }),
      ]),
    );
  });

  it("opens branch menu and cherry-picks from that branch", () => {
    const onOpenCherryPick = vi.fn();
    render(<BranchPopover onOpenCherryPick={onOpenCherryPick} />);
    fireEvent.click(screen.getByTestId("context-branch-trigger"));

    fireEvent.contextMenu(screen.getByText("feat/a"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cherry-pick 此分支的提交…" }));
    expect(onOpenCherryPick).toHaveBeenCalledWith(undefined, "feat/a");
  });

  it("opens file menu to view diff and toggle commit selection", () => {
    render(<ChangesSection />);
    const row = screen.getByTestId("changes-file-row");

    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "查看 Diff" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "勾选此文件以提交" }));
    expect(screen.getByLabelText("选择 src/a.ts")).toBeChecked();

    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "查看 Diff" }));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "wip",
      path: "src/a.ts",
    });
  });

  it("stages, stashes, and discards a change file from its menu", async () => {
    render(<ChangesSection />);
    const getRow = () => screen.getByTestId("changes-file-row");

    fireEvent.contextMenu(getRow());
    expect(screen.getByRole("menuitem", { name: "暂存此文件（Stage）" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "暂存此文件（Stage）" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalledTimes(1));
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[0][1][0].kind).toEqual({
      type: "stage",
      files: ["src/a.ts"],
    });

    await waitFor(() => expect(getRow()).toBeInTheDocument());
    fireEvent.contextMenu(getRow());
    fireEvent.click(screen.getByRole("menuitem", { name: "Stash 此文件" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalledTimes(2));
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[1][1][0].kind).toEqual({
      type: "stashPush",
      message: null,
      includeUntracked: true,
      files: ["src/a.ts"],
    });

    await waitFor(() => expect(getRow()).toBeInTheDocument());
    fireEvent.contextMenu(getRow());
    fireEvent.click(screen.getByRole("menuitem", { name: "放弃此文件的更改…" }));
    expect(screen.getByTestId("discard-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "放弃更改" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalledTimes(3));
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[2][1][0].kind).toEqual({
      type: "discard",
      files: ["src/a.ts"],
    });
  });

  it("opens remote branch and stash menus", async () => {
    const onOpenBranchCreate = vi.fn();
    render(<RemoteStashPanel onOpenBranchCreate={onOpenBranchCreate} />);

    fireEvent.contextMenu(screen.getByText("origin/main"));
    fireEvent.click(screen.getByRole("menuitem", { name: "基于此创建本地分支…" }));
    expect(onOpenBranchCreate).toHaveBeenCalledWith("origin/main");

    fireEvent.contextMenu(screen.getByText(/WIP on main/));
    expect(screen.getByRole("menuitem", { name: "应用 Stash #0" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "弹出 Stash #0" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
    expect(vi.mocked(tauriApi.simulatePlan).mock.calls[0][1][0].kind).toEqual({
      type: "stashPop",
      index: 0,
    });
  });

  it("opens the file history from a change row", () => {
    const onOpenFileHistory = vi.fn();
    render(<ChangesSection onOpenFileHistory={onOpenFileHistory} />);

    fireEvent.contextMenu(screen.getByText("a.ts"));
    fireEvent.click(screen.getByRole("menuitem", { name: "查看此文件的提交历史…" }));
    expect(onOpenFileHistory).toHaveBeenCalledWith("src/a.ts");
  });

  it("compares two selected commits through the selection bar", () => {
    const onOpenCompare = vi.fn();
    // two commits: bbb2222 is the newer one, aaa1111 the base
    const snap = makeSnapshot();
    snap.commits = [
      {
        hash: "bbb2222",
        shortHash: "bbb2222",
        parents: ["aaa1111"],
        message: "feat: v2",
        author: "dev",
        date: "2026-12-17T00:00:00Z",
        refs: ["HEAD -> main"],
      },
      ...snap.commits,
    ];
    useJustGitStore.setState({ snapshot: snap });
    render(<GitGraph onOpenCompare={onOpenCompare} />);

    fireEvent.click(screen.getByText("init repo"), { metaKey: true });
    fireEvent.click(screen.getByText("feat: v2"), { metaKey: true });

    fireEvent.click(screen.getByTestId("graph-compare-button"));
    // the selection list is row-ordered (newest first), so the older
    // commit rides as the base
    expect(onOpenCompare).toHaveBeenCalledWith("aaa1111", "bbb2222");
  });

  it("shows the reflog and seeds a branch from an entry", async () => {
    const onOpenBranchCreate = vi.fn();
    vi.mocked(tauriApi.fetchReflog).mockResolvedValue([
      {
        selector: "HEAD@{0}",
        oid: "bbb2222aaa1111bbbb3333cccc4444dddd5555eeee",
        action: "commit: feat: v2",
      },
      {
        selector: "HEAD@{1}",
        oid: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa1111",
        action: "commit (initial): init repo",
      },
    ]);
    render(<GitGraph onOpenBranchCreate={onOpenBranchCreate} />);

    fireEvent.click(screen.getByTestId("graph-reflog-button"));
    const row = await screen.findByText("commit: feat: v2");
    expect(row).toBeInTheDocument();

    // the branch button on the second (older) entry seeds creation there
    const buttons = screen.getAllByRole("button", {
      name: "在此处新建分支…",
    });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(onOpenBranchCreate).toHaveBeenCalledWith("aaa1111aaa1111aaa1111aaa1111aaa1111aaa1111");
  });

  it("renders tags and executes their push and confirmed deletion", async () => {
    const snap = makeSnapshot();
    snap.tags = [{ name: "v1", oid: "ddd4444", annotated: true, targetOid: "aaa1111" }];
    snap.remotes = ["origin"];
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(planOutcome(snap, { sessionId: "s" }));
    useJustGitStore.setState({ snapshot: snap });
    render(<TagsSection />);

    expect(screen.getByText("v1")).toBeInTheDocument();

    // push executes against the first remote
    fireEvent.contextMenu(screen.getByText("v1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "推送此 Tag" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "tagPush",
            remote: "origin",
            tag: "v1",
          },
        }),
      ]),
    );

    // deletion asks for confirmation first
    fireEvent.contextMenu(screen.getByText("v1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "删除此 Tag…" }));
    expect(screen.getByText("删除标签 v1？")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-tag-delete"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "tagDelete",
            name: "v1",
          },
        }),
      ]),
    );
  });

  it("opens commit file context menu for compare, history, restore, revert, and reveal", async () => {
    vi.mocked(tauriApi.fetchCommitFiles).mockResolvedValue([{ path: "src/app.ts", status: "M" }]);
    const onOpenFileHistory = vi.fn();
    render(<GitGraph onOpenFileHistory={onOpenFileHistory} />);

    // expand commit to show its modified files
    fireEvent.click(screen.getByText("init repo"));
    const fileRow = await screen.findByTestId("commit-file-row");

    // 1. Compare with Working Tree
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "与当前工作区对比" }));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "commitToWip",
      hash: "aaa1111",
      path: "src/app.ts",
    });

    // 2. View file history
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "查看此文件的提交历史…" }));
    expect(onOpenFileHistory).toHaveBeenCalledWith("src/app.ts");

    // 3. Reveal in Finder
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "在访达中显示" }));
    expect(tauriApi.revealInFinder).toHaveBeenCalledWith("/repo/src/app.ts");

    // 4. Restore file to this commit (with confirmation)
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "恢复此文件到此提交版本…" }));
    expect(screen.getByText("恢复文件到 aaa1111？")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-commit-file-action"));
    await waitFor(() =>
      expect(tauriApi.restoreFileFromCommit).toHaveBeenCalledWith("/repo", "aaa1111", "src/app.ts"),
    );

    // 5. Revert this commit's changes to file (with confirmation)
    fireEvent.contextMenu(fileRow);
    fireEvent.click(screen.getByRole("menuitem", { name: "撤销此提交对该文件的改动…" }));
    expect(screen.getByText("撤销 aaa1111 对该文件的改动？")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-commit-file-action"));
    await waitFor(() =>
      expect(tauriApi.revertFileInCommit).toHaveBeenCalledWith("/repo", "aaa1111", "src/app.ts"),
    );
  });
});
