import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  BranchCreateModal,
  MergeModal,
  TagModal,
  WorktreeAddModal,
  ResetModal,
} from "../components/GuidedModals";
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
  fetchRemoteUrls: vi.fn(async () => []),
  fetchRecentCommitMessages: vi.fn(async () => []),
  queryCliLogs: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
  saveSettings: vi.fn(),
}));

function makeSnapshot(overrides?: {
  branch?: string;
  checkedOutIn?: string | null;
}): RepoSnapshot {
  const branch = overrides?.branch ?? "master";
  const checkedOutIn =
    overrides?.checkedOutIn === undefined ? "/repo" : overrides.checkedOutIn;
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [],
    branches: [
      {
        name: branch,
        headOid: "1111111",
        isCurrent: true,
        checkedOutIn,
      },
      { name: "feat/x", headOid: "2222222", isCurrent: false },
    ],
    commits: [],
    activeStatus: {
      branch,
      headOid: "1111111",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

const fingerprint = { branchHeads: { master: "1111111" }, worktreeStatuses: {} };

const readySimulation = {
  fingerprint,
  steps: [
    {
      opId: "any",
      status: "ready" as const,
      message: { code: "sim.merge.clean", params: { targetBranch: "master", count: "1" } },
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        title: { code: "cli.merge.noff.title", params: { source: "feat/x", target: "master" } },
        consequence: { code: "cli.merge.noff.consequence", params: { source: "feat/x", target: "master" } },
        reversibility: "safe" as const,
        commands: [],
      },
    },
  ],
  virtualCommits: [],
  virtualRefs: {},
  canApply: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue(
    planOutcome(makeSnapshot(), { sessionId: "s" })
  );
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(makeSnapshot());
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: makeSnapshot(),
    planQueue: [],
    simulation: null,
    execution: null,
    errorBanner: null,
    staleWarning: null,
    toast: null,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "system", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("MergeModal", () => {
  it("shows 3 comparison cards with scenario/graph/reversibility labels and queues squash", async () => {
    const onClose = vi.fn();
    render(<MergeModal isOpen={true} onClose={onClose} />);

    expect(screen.getByText(/Fast-Forward/)).toBeInTheDocument();
    expect(screen.getByText(/No-FF/)).toBeInTheDocument();
    expect(screen.getByText(/Squash/)).toBeInTheDocument();
    expect(screen.getAllByText(/适用场景/)).toHaveLength(3);
    expect(screen.getAllByText(/历史图影响/)).toHaveLength(3);
    expect(screen.getAllByText(/可逆性提示/)).toHaveLength(3);

    fireEvent.click(screen.getByText(/Squash（压缩为单提交）/));
    const queueBtn = screen.getByRole("button", { name: "加入计划队列" });
    expect(queueBtn).toBeDisabled();

    fireEvent.change(
      screen.getByPlaceholderText("填写 Squash 合并后的单一提交说明..."),
      { target: { value: "feat: squash feat/x" } }
    );
    expect(queueBtn).toBeEnabled();
    fireEvent.click(queueBtn);

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toMatchObject({
      type: "merge",
      strategy: "squash",
      sourceBranch: "feat/x",
      targetBranch: "master",
      squashMessage: "feat: squash feat/x",
    });
    expect(onClose).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 180));
  });

  it("立即 Apply runs simulate then apply immediately", async () => {
    const onClose = vi.fn();
    render(<MergeModal isOpen={true} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            worktreePath: "/repo",
            kind: expect.objectContaining({
              type: "merge",
              sourceBranch: "feat/x",
              targetBranch: "master",
              strategy: "noFf",
            }),
          }),
        ])
      )
    );
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("warns when target branch is not checked out and prepends a branch switch step", async () => {
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      snapshot: makeSnapshot({ branch: "master", checkedOutIn: null }),
      planQueue: [],
    });
    render(<MergeModal isOpen={true} onClose={vi.fn()} />);

    expect(
      screen.getByText(/尚未在任何 Worktree 中检出/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前置切分支步骤" }));
    let queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({ type: "branchSwitch", branch: "master" });

    fireEvent.click(screen.getByRole("button", { name: "加入计划队列" }));
    queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(2);
    expect(queue[1].kind).toMatchObject({ type: "merge" });
    await new Promise((r) => setTimeout(r, 180));
  });

  it("initializes defaults from the latest snapshot when opened", () => {
    useJustGitStore.setState({ snapshot: null });
    const { rerender } = render(<MergeModal isOpen={false} onClose={vi.fn()} />);

    useJustGitStore.setState({ snapshot: makeSnapshot() });
    rerender(<MergeModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "加入计划队列" }));

    expect(useJustGitStore.getState().planQueue).toHaveLength(1);
    expect(useJustGitStore.getState().planQueue[0].kind).toMatchObject({
      type: "merge",
      sourceBranch: "feat/x",
      targetBranch: "master",
    });
  });
});

describe("BranchCreateModal", () => {
  it("queues branch creation and supports 立即 Apply", async () => {
    const onClose = vi.fn();
    render(<BranchCreateModal isOpen={true} onClose={onClose} />);

    const nameInput = screen.getByPlaceholderText("例如: feat/login");
    const startInput = screen.getByPlaceholderText("起点分支，例如: main");
    expect(startInput).toHaveValue("master");
    expect(screen.getByRole("button", { name: "加入计划队列" })).toBeDisabled();

    fireEvent.change(nameInput, { target: { value: "feat/login" } });
    fireEvent.click(screen.getByRole("button", { name: "加入计划队列" }));
    expect(useJustGitStore.getState().planQueue[0].kind).toEqual({
      type: "branchCreate",
      name: "feat/login",
      startPoint: "master",
    });
    expect(onClose).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 180));

    vi.clearAllMocks();
    useJustGitStore.setState({ planQueue: [] });
    const { rerender } = render(
      <BranchCreateModal isOpen={true} onClose={onClose} />
    );
    fireEvent.change(screen.getAllByPlaceholderText("例如: feat/login")[1], {
      target: { value: "feat/now" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "立即 Apply" })[1]);
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            kind: {
              type: "branchCreate",
              name: "feat/now",
              startPoint: "master",
            },
          }),
        ])
      )
    );
    rerender(<BranchCreateModal isOpen={false} onClose={onClose} />);
  });
});

describe("WorktreeAddModal", () => {
  it("supports queueing and immediate apply for worktree creation", async () => {
    const onClose = vi.fn();
    render(<WorktreeAddModal isOpen={true} onClose={onClose} />);

    const pathInput = screen.getByPlaceholderText("Worktree 目录路径");
    await waitFor(() =>
      expect(pathInput).toHaveValue("/repo/.worktrees/new-branch")
    );
    fireEvent.change(screen.getByPlaceholderText("分支名称，例如: feat/agent-1"), {
      target: { value: "feat/agent-1" },
    });
    expect(pathInput).toHaveValue("/repo/.worktrees/feat-agent-1");
    fireEvent.click(screen.getByRole("button", { name: "加入计划队列" }));

    expect(useJustGitStore.getState().planQueue[0].kind).toEqual({
      type: "worktreeAdd",
      path: "/repo/.worktrees/feat-agent-1",
      branch: "feat/agent-1",
      createBranch: true,
      startPoint: "HEAD",
    });
    expect(onClose).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 180));

    vi.clearAllMocks();
    useJustGitStore.setState({ planQueue: [] });
    render(<WorktreeAddModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.change(
      screen.getAllByPlaceholderText("分支名称，例如: feat/agent-1")[1],
      { target: { value: "feat/agent-2" } }
    );
    fireEvent.click(screen.getAllByRole("button", { name: "立即 Apply" })[1]);
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            kind: expect.objectContaining({
              type: "worktreeAdd",
              branch: "feat/agent-2",
            }),
          }),
        ])
      )
    );
  });

  it("uses the project worktreeRoot setting for the default path", async () => {
    useJustGitStore.setState({
      settings: {
        version: 1,
        global: { ...DEFAULT_SETTINGS.global, theme: "system", locale: "zh-CN" },
        projects: { "/repo/.git": { worktreeRoot: ".agents/worktree" } },
      },
    });
    render(<WorktreeAddModal isOpen={true} onClose={vi.fn()} />);
    const pathInput = screen.getByPlaceholderText("Worktree 目录路径");
    fireEvent.change(screen.getByPlaceholderText("分支名称，例如: feat/agent-1"), {
      target: { value: "feat/agent-9" },
    });
    expect(pathInput).toHaveValue("/repo/.agents/worktree/feat-agent-9");

    fireEvent.change(pathInput, { target: { value: "/custom/wt" } });
    fireEvent.change(screen.getByPlaceholderText("分支名称，例如: feat/agent-1"), {
      target: { value: "feat/agent-10" },
    });
    expect(pathInput).toHaveValue("/custom/wt");
  });
});

describe("ResetModal", () => {
  it("defaults to mixed, switches modes with hints, and queues the reset", () => {
    const onClose = vi.fn();
    render(
      <ResetModal isOpen={true} onClose={onClose} initialTarget="aaa1111" />
    );

    expect(screen.getByText(/master/)).toBeInTheDocument();
    expect(screen.getByText(/aaa1111/)).toBeInTheDocument();
    // mixed is the default and stays unselected-free in the queue
    expect(screen.getByTestId("reset-mode-mixed").className).toContain(
      "border-preview"
    );
    // picking hard surfaces the dirty-worktree warning
    fireEvent.click(screen.getByTestId("reset-mode-hard"));
    expect(
      screen.getByText(/--hard 要求工作区干净/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "加入计划队列" }));
    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "reset",
      target: "aaa1111",
      mode: "hard",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("runs 立即 Apply through simulate and apply", async () => {
    render(<ResetModal isOpen={true} onClose={vi.fn()} initialTarget="bbb2222" />);
    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));
    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    expect(tauriApi.applyPlan).toHaveBeenCalledWith(
      "/repo",
      fingerprint,
      [expect.objectContaining({ kind: { type: "reset", target: "bbb2222", mode: "mixed" } })],
      "/repo"
    );
  });

  it("refuses a target that is not a bare object id", () => {
    render(<ResetModal isOpen={true} onClose={vi.fn()} initialTarget="not-a-hash" />);
    expect(screen.getByRole("button", { name: "加入计划队列" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "立即 Apply" })).toBeDisabled();
  });
});

describe("TagModal", () => {
  it("prefills HEAD as the target and queues annotated creation", () => {
    const onClose = vi.fn();
    render(<TagModal isOpen={true} onClose={onClose} />);

    // the target defaults to the current head
    expect(screen.getByTestId("tag-target")).toHaveValue("1111111");
    fireEvent.change(screen.getByTestId("tag-name"), {
      target: { value: "v9" },
    });
    fireEvent.change(screen.getByTestId("tag-message"), {
      target: { value: "release" },
    });
    fireEvent.click(screen.getByRole("button", { name: "加入计划" }));

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "tagCreate",
      name: "v9",
      target: "1111111",
      message: "release",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("disables submission for an invalid tag name", () => {
    render(<TagModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.change(screen.getByTestId("tag-name"), {
      target: { value: "-rf" },
    });
    expect(screen.getByRole("button", { name: "加入计划" })).toBeDisabled();
  });
});
