import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { InspectorPanel } from "../components/InspectorPanel";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";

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
  ],
  branches: [{ name: "main", headOid: "aaa1111", isCurrent: true, checkedOutIn: "/repo" }],
  commits: [
    {
      hash: "aaa1111ffff",
      shortHash: "aaa1111",
      parents: ["bbb2222ffff"],
      message: "feat: login",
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
      { path: "a.ts", indexStatus: ".", worktreeStatus: "M", untracked: false, unmerged: false },
      { path: "b.ts", indexStatus: "A", worktreeStatus: ".", untracked: false, unmerged: false },
    ],
    hasConflicts: false,
    operationInProgress: "none",
  },
  recovery: null,
};

const fingerprint = { branchHeads: { main: "aaa1111" }, worktreeStatuses: {} };

const readySimulation = {
  fingerprint,
  steps: [
    {
      opId: "any",
      status: "ready" as const,
      messageZh: "预计创建新提交",
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        titleZh: "提交变更",
        consequenceZh: "生成新提交",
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
  vi.mocked(tauriApi.getFileDiff).mockResolvedValue("+hello");
  vi.mocked(tauriApi.getCommitFiles).mockResolvedValue([
    { path: "hello.ts", status: "M" },
  ]);
  vi.mocked(tauriApi.getCommitDiff).mockResolvedValue(
    "diff --git a/hello.ts b/hello.ts\n@@ -0,0 +1 @@\n+export const a = 1;"
  );
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue({
    sessionId: "s",
    state: "completed",
    currentIndex: 0,
    totalSteps: 1,
    conflictedFiles: [],
    warnings: [],
  });
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(snapshot);
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);

  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot,
    selectedTarget: { type: "wip" },
    inspectorTab: "details",
    planQueue: [],
    simulation: null,
    simulating: false,
    execution: null,
    errorBanner: null,
    staleWarning: null,
    toastMessage: null,
  });
});

describe("InspectorPanel — WIP details", () => {
  it("shows virtual file checkboxes, external staged badge, diff, and queues commit without applying", async () => {
    render(<InspectorPanel />);

    expect(screen.getByText("// WIP")).toBeInTheDocument();
    expect(screen.getByText("2 个文件有改动")).toBeInTheDocument();
    expect(screen.getByText("外部已暂存")).toBeInTheDocument();
    expect(screen.getByLabelText("选择 b.ts")).toBeChecked();
    expect(screen.getByLabelText("选择 a.ts")).not.toBeChecked();
    expect(await screen.findByText("+hello")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("选择 a.ts"));
    fireEvent.click(screen.getByText("b.ts"));
    await waitFor(() =>
      expect(tauriApi.getFileDiff).toHaveBeenCalledWith("/repo", "b.ts", true)
    );

    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
      target: { value: "feat: update a and b" },
    });
    fireEvent.click(screen.getByRole("button", { name: "加入计划" }));

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "commit",
      files: ["b.ts", "a.ts"],
      message: "feat: update a and b",
    });
    expect(useJustGitStore.getState().inspectorTab).toBe("plan");
    expect(tauriApi.applyPlan).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 180));
  });

  it("立即 Apply simulates first and applies the commit immediately", async () => {
    render(<InspectorPanel />);
    fireEvent.click(screen.getByLabelText("选择 a.ts"));
    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
      target: { value: "feat: immediate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));

    await waitFor(() => expect(tauriApi.simulatePlan).toHaveBeenCalled());
    await waitFor(() =>
      expect(tauriApi.applyPlan).toHaveBeenCalledWith(
        "/repo",
        fingerprint,
        expect.arrayContaining([
          expect.objectContaining({
            kind: {
              type: "commit",
              files: ["b.ts", "a.ts"],
              message: "feat: immediate",
            },
          }),
        ])
      )
    );
  });

  it("disables commit actions until files are selected and message is entered", () => {
    render(<InspectorPanel />);
    expect(screen.getByRole("button", { name: "立即 Apply" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "加入计划" })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("选择 b.ts"));
    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
      target: { value: "only message" },
    });
    expect(screen.getByRole("button", { name: "立即 Apply" })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("选择 a.ts"));
    expect(screen.getByRole("button", { name: "立即 Apply" })).toBeEnabled();
  });
});

describe("InspectorPanel — Commit details", () => {
  it("loads commit files and diff and renders metadata", async () => {
    useJustGitStore.setState({
      selectedTarget: { type: "commit", hash: "aaa1111ffff" },
    });
    render(<InspectorPanel />);

    await waitFor(() =>
      expect(tauriApi.getCommitFiles).toHaveBeenCalledWith("/repo", "aaa1111ffff")
    );
    expect(await screen.findByText("hello.ts")).toBeInTheDocument();
    await waitFor(() =>
      expect(tauriApi.getCommitDiff).toHaveBeenCalledWith(
        "/repo",
        "aaa1111ffff",
        "hello.ts"
      )
    );
    expect(await screen.findByText("+export const a = 1;")).toBeInTheDocument();
    expect(screen.getByText("feat: login")).toBeInTheDocument();
    expect(screen.getByText("aaa1111ffff")).toBeInTheDocument();
    expect(screen.getByText("dev")).toBeInTheDocument();
    expect(screen.getByText("bbb2222")).toBeInTheDocument();
  });
});

describe("InspectorPanel — Plan queue", () => {
  const ops = [
    {
      id: "op-1",
      worktreePath: "/repo",
      kind: {
        type: "merge" as const,
        sourceBranch: "feat/a",
        targetBranch: "main",
        strategy: "noFf" as const,
        squashMessage: null,
      },
    },
    {
      id: "op-2",
      worktreePath: "/repo",
      kind: { type: "branchDelete" as const, branch: "feat/a", force: false },
    },
  ];

  const planSimulation = {
    fingerprint,
    virtualCommits: [],
    virtualRefs: {},
    canApply: false,
    steps: [
      {
        opId: "op-1",
        status: "conflictPredicted" as const,
        messageZh: "预检发现合并冲突",
        predictedConflicts: ["auth.ts"],
        diffSummary: [],
        explanation: {
          titleZh: "Merge（No-FF）",
          consequenceZh: "强制生成双父提交",
          reversibility: "safe" as const,
          commands: [],
        },
      },
      {
        opId: "op-2",
        status: "blockedByPrevious" as const,
        messageZh: "等待前置步骤",
        predictedConflicts: [],
        diffSummary: [],
        explanation: {
          titleZh: "删除分支",
          consequenceZh: "删除已合并分支",
          reversibility: "safe" as const,
          commands: [],
        },
      },
    ],
  };

  it("shows status badges, predicted conflicts, disables Apply Plan when cannot apply, and clears queue", () => {
    useJustGitStore.setState({
      inspectorTab: "plan",
      planQueue: ops,
      simulation: planSimulation,
    });
    render(<InspectorPanel />);

    expect(screen.getByText("预计冲突")).toBeInTheDocument();
    expect(screen.getByText("等待前置")).toBeInTheDocument();
    expect(screen.getByText(/auth\.ts/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apply Plan \(2\)/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "清空计划" }));
    expect(useJustGitStore.getState().planQueue).toHaveLength(0);
  });

  it("reorders and removes plan steps", () => {
    useJustGitStore.setState({
      inspectorTab: "plan",
      planQueue: ops,
      simulation: { ...planSimulation, canApply: true },
    });
    render(<InspectorPanel />);

    fireEvent.click(screen.getByLabelText("上移第 2 步"));
    expect(useJustGitStore.getState().planQueue.map((o) => o.id)).toEqual([
      "op-2",
      "op-1",
    ]);

    fireEvent.click(screen.getByLabelText("删除第 1 步"));
    expect(useJustGitStore.getState().planQueue.map((o) => o.id)).toEqual(["op-1"]);
    expect(screen.getByRole("button", { name: /Apply Plan \(1\)/ })).toBeEnabled();
    useJustGitStore.getState().clearPlan();
  });

  it("switches between details and plan tabs", () => {
    const { rerender } = render(<InspectorPanel />);
    fireEvent.click(screen.getByRole("button", { name: /计划 \(0\)/ }));
    expect(useJustGitStore.getState().inspectorTab).toBe("plan");
    expect(screen.getByRole("button", { name: /Apply Plan \(0\)/ })).toBeDisabled();

    useJustGitStore.setState({ selectedTarget: { type: "wip" } });
    rerender(<InspectorPanel />);
    fireEvent.click(screen.getByRole("button", { name: /详情/ }));
    expect(useJustGitStore.getState().inspectorTab).toBe("details");
  });
});
