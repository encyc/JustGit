import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GitGraph } from "../components/GitGraph";
import { PlanQueuePanel } from "../components/PlanQueuePanel";
import { CliLogDrawer } from "../components/CliLogDrawer";
import { useJustGitStore } from "../store/useJustGitStore";

vi.mock("../api/tauri", () => ({
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getFileDiff: vi.fn(),
  explainGitOperation: vi.fn(),
  simulatePlan: vi.fn(),
  applyPlan: vi.fn(),
  getConflicts: vi.fn(),
  getConflictStages: vi.fn(),
  resolveConflictFile: vi.fn(),
  continuePlan: vi.fn(),
  abortCurrentStep: vi.fn(),
  rollbackWholePlan: vi.fn(),
  queryCliLogs: vi.fn().mockResolvedValue([]),
}));

describe("GitGraph, PlanQueuePanel, and CliLogDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useJustGitStore.setState({
      repoPath: "/repo",
      snapshot: {
        repoPath: "/repo",
        commonDir: "/repo/.git",
        worktrees: [],
        branches: [],
        commits: [
          {
            hash: "1111111",
            shortHash: "1111111",
            parents: [],
            message: "init",
            author: "dev",
            date: "2026-12-15T10:00:00Z",
            refs: ["HEAD -> main"],
          },
        ],
        activeStatus: {
          branch: "main",
          headOid: "1111111",
          ahead: 0,
          behind: 0,
          files: [],
          hasConflicts: false,
          operationInProgress: "none",
        },
        recovery: null,
      },
      planQueue: [
        {
          id: "op-1",
          worktreePath: "/repo",
          kind: {
            type: "merge",
            sourceBranch: "feat/a",
            targetBranch: "main",
            strategy: "noFf",
            squashMessage: null,
          },
        },
        {
          id: "op-2",
          worktreePath: "/repo",
          kind: { type: "branchDelete", branch: "feat/a", force: false },
        },
      ],
      simulation: {
        fingerprint: { branchHeads: {}, worktreeStatuses: {} },
        virtualCommits: [
          {
            hash: "v-99999",
            shortHash: "v-99999",
            parents: ["1111111"],
            message: "Merge feat/a",
            branch: "main",
            stepId: "op-1",
          },
        ],
        virtualRefs: { main: "v-99999" },
        canApply: false,
        steps: [
          {
            opId: "op-1",
            status: "conflictPredicted",
            messageZh: "预检发现合并冲突",
            predictedConflicts: ["auth.ts"],
            diffSummary: [],
            explanation: {
              titleZh: "Merge（No-FF）",
              consequenceZh: "强制生成双父提交",
              reversibility: "safe",
              commands: [
                {
                  program: "git",
                  args: ["merge", "--no-ff", "feat/a"],
                  display: "git merge --no-ff feat/a",
                  summaryZh: "强制生成合并提交",
                  flags: [{ flag: "--no-ff", meaningZh: "禁止快进，保留分支轨迹" }],
                },
              ],
            },
          },
          {
            opId: "op-2",
            status: "blockedByPrevious",
            messageZh: "等待前置步骤",
            predictedConflicts: [],
            diffSummary: [],
            explanation: {
              titleZh: "删除分支",
              consequenceZh: "删除已合并分支",
              reversibility: "safe",
              commands: [],
            },
          },
        ],
      },
      cliLogs: [
        {
          id: "l1",
          timestamp: "2026-12-15T10:00:00Z",
          repoPath: "/repo",
          opKind: "merge",
          summaryZh: "合并",
          command: "git merge --no-ff feat/a",
          args: ["merge", "--no-ff", "feat/a"],
          exitCode: 0,
          durationMs: 20,
        },
        {
          id: "l2",
          timestamp: "2026-12-15T09:50:00Z",
          repoPath: "/repo",
          opKind: "commit",
          summaryZh: "提交",
          command: "git commit -m wip",
          args: ["commit", "-m", "wip"],
          exitCode: 0,
          durationMs: 10,
        },
      ],
    });
  });

  it("GitGraph renders virtual commit preview nodes and toggles before/after", () => {
    render(<GitGraph />);
    expect(screen.getByTestId("virtual-commit-node")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /仅看当前/ }));
    expect(screen.queryByTestId("virtual-commit-node")).not.toBeInTheDocument();
  });

  it("PlanQueuePanel shows step badges and disables Apply Plan when canApply is false", () => {
    render(<PlanQueuePanel />);
    expect(screen.getByText("预计冲突")).toBeInTheDocument();
    expect(screen.getByText("等待前置")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apply Plan/ })).toBeDisabled();
  });

  it("CliLogDrawer displays upcoming commands with flag explanations and filters history logs", () => {
    render(<CliLogDrawer />);
    expect(screen.getByText("git merge --no-ff feat/a")).toBeInTheDocument();
    expect(screen.getByText(/禁止快进，保留分支轨迹/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /命令学习日志/ }));
    expect(screen.getByText("git commit -m wip")).toBeInTheDocument();
  });
});
