import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { formatBinding } from "../commands/model";
import { ChangesSection } from "../components/ChangesSection";
import { useJustGitStore } from "../store/useJustGitStore";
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

const readySimulation = {
  fingerprint: { branchHeads: {}, worktreeStatuses: {} },
  steps: [
    {
      opId: "op-1",
      status: "ready" as const,
      message: { code: "sim.commit.created", params: { count: "2" } },
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        title: { code: "cli.commit.title", params: { count: "2" } },
        consequence: { code: "cli.commit.consequence" },
        reversibility: "safe" as const,
        commands: [],
      },
    },
  ],
  virtualCommits: [],
  virtualRefs: {},
  canApply: true,
};

function makeSnapshot(files: RepoSnapshot["activeStatus"]["files"]): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [],
    branches: [],
    commits: [],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files,
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.fetchCommitMessage).mockResolvedValue("");
  // the outcome carries the converged snapshot the mock store currently holds
  vi.mocked(tauriApi.applyPlan).mockImplementation(async () =>
    planOutcome(useJustGitStore.getState().snapshot ?? makeSnapshot([]), {
      sessionId: "s1",
    }),
  );
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(null as never);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: makeSnapshot([
      {
        path: "src/a.ts",
        indexStatus: ".",
        worktreeStatus: "M",
        untracked: false,
        unmerged: false,
      },
      {
        path: "src/b.ts",
        indexStatus: "M",
        worktreeStatus: ".",
        untracked: false,
        unmerged: false,
      },
    ]),
    selectedFile: null,
    diffTabs: [],
    execution: null,
    errorBanner: null,
    toast: null,
  });
});

describe("ChangesSection", () => {
  it("passes the empty and signed commit options through to the op", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    render(<ChangesSection />);

    // clear the default file selection so an empty commit is possible
    fireEvent.click(screen.getByRole("checkbox", { name: /选择 src\/b\.ts|b\.ts/ }));
    fireEvent.click(screen.getByTestId("commit-allow-empty"));
    fireEvent.click(screen.getByTestId("commit-sign"));
    const message = screen.getByTestId("commit-message");
    fireEvent.change(message, { target: { value: "empty but signed" } });
    fireEvent.keyDown(message, { key: "Enter", metaKey: true });

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: expect.objectContaining({
            type: "commit",
            files: [],
            allowEmpty: true,
            sign: true,
          }),
        }),
      ]),
    );
  });

  it("offers recent commit messages for reuse in the message box", async () => {
    vi.mocked(tauriApi.fetchRecentCommitMessages).mockResolvedValue([
      "feat: first\n\nbody line",
      "fix: second",
    ]);
    render(<ChangesSection />);

    // the button enables once the recent messages resolve
    await waitFor(() => expect(screen.getByTestId("commit-reuse")).toBeEnabled());
    fireEvent.click(screen.getByTestId("commit-reuse"));
    const list = await screen.findByTestId("commit-reuse-list");
    expect(list).toBeInTheDocument();
    fireEvent.click(screen.getByText("fix: second"));
    expect(screen.getByTestId("commit-message")).toHaveValue("fix: second");
    // the list closes after picking
    expect(screen.queryByTestId("commit-reuse-list")).not.toBeInTheDocument();
  });

  it("renders a folder tree, defaults selection to externally staged files, and opens diff tabs", () => {
    render(<ChangesSection />);

    expect(screen.getByText("更改 (2)")).toBeInTheDocument();
    expect(screen.getByText("已选 1 / 2")).toBeInTheDocument();
    // staged (b.ts) and unstaged (a.ts) changes render as separate groups
    expect(screen.getByText("暂存的更改")).toBeInTheDocument();
    expect(screen.getByText("未暂存的更改")).toBeInTheDocument();
    expect(screen.getAllByText("src")).toHaveLength(2);
    expect(screen.getByText("b.ts")).toBeInTheDocument();

    fireEvent.click(screen.getByText("a.ts"));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "wip",
      path: "src/a.ts",
    });
    expect(useJustGitStore.getState().diffTabs).toEqual([{ source: "wip", path: "src/a.ts" }]);

    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    expect(screen.getByText("已选 2 / 2")).toBeInTheDocument();
  });

  it("shows a single plain list when nothing is staged", () => {
    useJustGitStore.setState({
      snapshot: makeSnapshot([
        {
          path: "src/a.ts",
          indexStatus: ".",
          worktreeStatus: "M",
          untracked: false,
          unmerged: false,
        },
      ]),
    });
    render(<ChangesSection />);
    expect(screen.queryByText("暂存的更改")).not.toBeInTheDocument();
    expect(screen.queryByText("未暂存的更改")).not.toBeInTheDocument();
    expect(screen.getByText("a.ts")).toBeInTheDocument();
  });

  it("collapses directories and commits immediately without a queue button", async () => {
    render(<ChangesSection />);
    fireEvent.click(screen.getAllByText("src")[0]);
    expect(screen.queryByText("a.ts")).not.toBeInTheDocument();
    expect(screen.queryByText("b.ts")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText("src")[0]);
    expect(screen.getByText("a.ts")).toBeInTheDocument();

    expect(screen.queryByLabelText("加入计划")).not.toBeInTheDocument();
    const commitBtn = screen.getByRole("button", { name: "提交到 main" });
    expect(commitBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    const primarySubmit = formatBinding({ key: "Enter", primary: true });
    fireEvent.change(screen.getByPlaceholderText(`消息（${primarySubmit} 提交到 "main"）`), {
      target: { value: "feat: a" },
    });
    expect(commitBtn).toBeEnabled();
    fireEvent.click(commitBtn);

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "commit",
            files: ["src/b.ts", "src/a.ts"],
            message: "feat: a",
          },
        }),
      ]),
    );
    await waitFor(() => expect(screen.getByPlaceholderText(/消息/)).toHaveValue(""));
  });

  it("commits immediately via the primary button and Cmd+Enter", async () => {
    render(<ChangesSection />);
    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    const input = screen.getByPlaceholderText(/消息/);
    fireEvent.change(input, { target: { value: "feat: commit" } });
    fireEvent.click(screen.getByRole("button", { name: "提交到 main" }));

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            kind: expect.objectContaining({
              type: "commit",
              message: "feat: commit",
            }),
          }),
        ]),
      ),
    );
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());

    vi.clearAllMocks();
    fireEvent.change(input, { target: { value: "feat: shortcut" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
  });

  it("shows clean state when there are no changes", () => {
    useJustGitStore.setState({ snapshot: makeSnapshot([]) });
    render(<ChangesSection />);
    expect(screen.getByText("工作区干净，没有未提交改动。")).toBeInTheDocument();
  });

  it("supports amending the latest commit and prefills the full HEAD message", async () => {
    const snap = makeSnapshot([
      {
        path: "BotPage.tsx",
        indexStatus: ".",
        worktreeStatus: "M",
        untracked: false,
        unmerged: false,
      },
    ]);
    snap.commits = [
      {
        hash: "aaa1111",
        shortHash: "aaa1111",
        parents: [],
        message: "feat: initial bot page",
        author: "Dev",
        date: "2026-12-16",
        refs: ["HEAD -> main"],
      },
    ];
    useJustGitStore.setState({ snapshot: snap });
    // the graph only carries the subject; git holds the body too
    vi.mocked(tauriApi.fetchCommitMessage).mockResolvedValue(
      "feat: initial bot page\n\nRenders the bot grid.",
    );

    render(<ChangesSection />);
    fireEvent.click(screen.getByLabelText("选择 BotPage.tsx"));
    const amendCheckbox = screen.getByLabelText("追加到最新提交 (Amend)");
    fireEvent.click(amendCheckbox);

    const textarea = (await screen.findByTestId("commit-message")) as HTMLTextAreaElement;
    await waitFor(() =>
      expect(textarea.value).toBe("feat: initial bot page\n\nRenders the bot grid."),
    );
    expect(tauriApi.fetchCommitMessage).toHaveBeenCalledWith("/repo", "aaa1111");
    expect(screen.getByRole("button", { name: "Amend 到 main" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Amend 到 main" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "commit",
            files: ["BotPage.tsx"],
            message: "feat: initial bot page\n\nRenders the bot grid.",
            amend: true,
          },
        }),
      ]),
    );
  });

  it("accepts a multi-line commit message and falls back to the subject", async () => {
    vi.mocked(tauriApi.fetchCommitMessage).mockRejectedValue(
      Object.assign(new Error("boom"), { code: "git_command_failed" }),
    );
    render(<ChangesSection />);
    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));

    const textarea = screen.getByTestId("commit-message") as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: { value: "feat: x\n\nbody paragraph" },
    });
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: expect.objectContaining({
            type: "commit",
            message: "feat: x\n\nbody paragraph",
          }),
        }),
      ]),
    );
  });

  it("amend falls back to the graph subject when git is unreachable", async () => {
    // HEAD carries a body the graph does not show, but the fetch fails.
    const snap = makeSnapshot([
      { path: "a.ts", indexStatus: ".", worktreeStatus: "M", untracked: false, unmerged: false },
    ]);
    snap.commits = [
      {
        hash: "aaa1111",
        shortHash: "aaa1111",
        parents: [],
        message: "feat: initial bot page",
        author: "Dev",
        date: "2026-12-16",
        refs: ["HEAD -> main"],
      },
    ];
    useJustGitStore.setState({ snapshot: snap });
    vi.mocked(tauriApi.fetchCommitMessage).mockRejectedValue(
      Object.assign(new Error("boom"), { code: "git_command_failed" }),
    );
    render(<ChangesSection />);
    fireEvent.click(screen.getByLabelText("追加到最新提交 (Amend)"));

    await waitFor(() =>
      expect((screen.getByTestId("commit-message") as HTMLTextAreaElement).value).toBe(
        "feat: initial bot page",
      ),
    );
  });

  it("stages every file that still has unstaged changes in one operation", async () => {
    useJustGitStore.setState({
      snapshot: makeSnapshot([
        {
          path: "src/a.ts",
          indexStatus: ".",
          worktreeStatus: "M",
          untracked: false,
          unmerged: false,
        },
        // partly staged: its remaining worktree change counts as unstaged
        {
          path: "src/b.ts",
          indexStatus: "M",
          worktreeStatus: "M",
          untracked: false,
          unmerged: false,
        },
        {
          path: "src/c.ts",
          indexStatus: "M",
          worktreeStatus: ".",
          untracked: false,
          unmerged: false,
        },
        {
          path: "notes.txt",
          indexStatus: "?",
          worktreeStatus: "?",
          untracked: true,
          unmerged: false,
        },
      ]),
    });
    render(<ChangesSection />);

    fireEvent.click(screen.getByLabelText("全部暂存"));

    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
      expect.objectContaining({
        kind: { type: "stage", files: ["src/a.ts", "src/b.ts", "notes.txt"] },
      }),
    ]);
  });

  it("unstages every staged file in one operation", async () => {
    render(<ChangesSection />);

    fireEvent.click(screen.getByLabelText("全部取消暂存"));

    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
      expect.objectContaining({ kind: { type: "unstage", files: ["src/b.ts"] } }),
    ]);
  });

  it("asks for confirmation before discarding every change", async () => {
    render(<ChangesSection />);

    fireEvent.click(screen.getByLabelText("全部放弃更改"));
    expect(screen.getByTestId("discard-confirm")).toHaveTextContent("2 个文件");
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByTestId("discard-confirm")).not.toBeInTheDocument();
    expect(tauriApi.simulatePlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("全部放弃更改"));
    fireEvent.click(screen.getByRole("button", { name: "放弃更改" }));

    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
      expect.objectContaining({
        kind: { type: "discard", files: ["src/a.ts", "src/b.ts"] },
      }),
    ]);
  });

  it("disables a bulk action that has nothing to act on", () => {
    useJustGitStore.setState({
      snapshot: makeSnapshot([
        {
          path: "src/b.ts",
          indexStatus: "M",
          worktreeStatus: ".",
          untracked: false,
          unmerged: false,
        },
      ]),
    });
    render(<ChangesSection />);

    expect(screen.getByLabelText("全部暂存")).toBeDisabled();
    expect(screen.getByLabelText("全部取消暂存")).toBeEnabled();
    expect(screen.getByLabelText("全部放弃更改")).toBeEnabled();
  });

  it("leaves conflicted files to the conflict resolver", () => {
    useJustGitStore.setState({
      snapshot: makeSnapshot([
        {
          path: "src/c.ts",
          indexStatus: "U",
          worktreeStatus: "U",
          untracked: false,
          unmerged: true,
        },
      ]),
    });
    render(<ChangesSection />);

    expect(screen.getByLabelText("全部暂存")).toBeDisabled();
    expect(screen.getByLabelText("全部取消暂存")).toBeDisabled();
    expect(screen.getByLabelText("全部放弃更改")).toBeDisabled();
  });

  it("hides the bulk actions while the section is collapsed", () => {
    render(<ChangesSection />);
    expect(screen.getByLabelText("全部暂存")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "折叠 更改 (2)" }));

    expect(screen.queryByLabelText("全部暂存")).not.toBeInTheDocument();
  });
});
