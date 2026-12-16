import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ChangesSection } from "../components/ChangesSection";
import { useJustGitStore } from "../store/useJustGitStore";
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
  // the outcome carries the converged snapshot the mock store currently holds
  vi.mocked(tauriApi.applyPlan).mockImplementation(async () =>
    planOutcome(useJustGitStore.getState().snapshot ?? makeSnapshot([]), {
      sessionId: "s1",
    })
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
    planQueue: [],
    simulation: null,
    execution: null,
    errorBanner: null,
    toast: null,
  });
});

describe("ChangesSection", () => {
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
    expect(useJustGitStore.getState().diffTabs).toEqual([
      { source: "wip", path: "src/a.ts" },
    ]);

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

  it("collapses directories and queues a WIP commit", () => {
    render(<ChangesSection />);
    fireEvent.click(screen.getAllByText("src")[0]);
    expect(screen.queryByText("a.ts")).not.toBeInTheDocument();
    expect(screen.queryByText("b.ts")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText("src")[0]);
    expect(screen.getByText("a.ts")).toBeInTheDocument();

    const queueBtn = screen.getByLabelText("加入计划");
    expect(queueBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    fireEvent.change(screen.getByPlaceholderText(/消息（⌘Enter 提交到 "main"）/), {
      target: { value: "feat: a" },
    });
    expect(queueBtn).toBeEnabled();
    fireEvent.click(queueBtn);

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "commit",
      files: ["src/b.ts", "src/a.ts"],
      message: "feat: a",
    });
    expect(screen.getByPlaceholderText(/消息/)).toHaveValue("");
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
        ])
      )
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

  it("supports amending the latest commit and prefills the HEAD message", () => {
    const snap = makeSnapshot([
      { path: "BotPage.tsx", indexStatus: ".", worktreeStatus: "M", untracked: false, unmerged: false },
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

    render(<ChangesSection />);
    fireEvent.click(screen.getByLabelText("选择 BotPage.tsx"));
    const amendCheckbox = screen.getByLabelText("追加到最新提交 (Amend)");
    fireEvent.click(amendCheckbox);

    const input = screen.getByPlaceholderText(/消息/) as HTMLInputElement;
    expect(input.value).toBe("feat: initial bot page");
    expect(screen.getByRole("button", { name: "Amend 到 main" })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("加入计划"));
    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "commit",
      files: ["BotPage.tsx"],
      message: "feat: initial bot page",
      amend: true,
    });
  });
});
