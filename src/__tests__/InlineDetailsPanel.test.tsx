import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { InlineDetailsPanel } from "../components/InlineDetailsPanel";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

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
  getSettings: vi.fn(),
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.getCommitFiles).mockResolvedValue([
    { path: "src/a.ts", status: "M" },
  ]);
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue({
    sessionId: "s1",
    state: "completed",
    currentIndex: 0,
    totalSteps: 1,
    conflictedFiles: [],
    warnings: [],
  });
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(null as never);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: {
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
        files: [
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
        ],
        hasConflicts: false,
        operationInProgress: "none",
      },
      recovery: null,
    },
    selectedFile: null,
    planQueue: [],
    simulation: null,
    execution: null,
    errorBanner: null,
    toast: null,
  });
});

describe("InlineDetailsPanel (WIP)", () => {
  it("selects files, selects WIP diff file, and queues a commit operation", () => {
    render(<InlineDetailsPanel target={{ type: "wip" }} />);

    fireEvent.click(screen.getByText("src/a.ts"));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "wip",
      path: "src/a.ts",
    });

    const queueBtn = screen.getByRole("button", { name: "加入计划" });
    expect(queueBtn).toBeDisabled();

    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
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
    expect(screen.getByPlaceholderText("输入 Commit 提交说明...")).toHaveValue("");
  });

  it("runs immediate apply via executeNow", async () => {
    render(<InlineDetailsPanel target={{ type: "wip" }} />);
    fireEvent.click(screen.getByLabelText("选择 src/a.ts"));
    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
      target: { value: "feat: apply" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        expect.arrayContaining([
          expect.objectContaining({
            kind: expect.objectContaining({
              type: "commit",
              message: "feat: apply",
            }),
          }),
        ])
      )
    );
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
  });
});
