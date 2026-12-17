import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PlanSidebar } from "../components/PlanSidebar";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import { emptySnapshot, planOutcome } from "./helpers";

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(null as never);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    planQueue: [],
    simulation: null,
    simulating: false,
    staleWarning: null,
    planSidebarOpen: true,
    execution: null,
    errorBanner: null,
    toast: null,
  });
});

describe("PlanSidebar", () => {
  it("shows empty state, collapses, and disables actions when queue is empty", () => {
    render(<PlanSidebar />);
    expect(screen.getByTestId("plan-sidebar")).toBeInTheDocument();
    expect(screen.getByText(/计划队列为空/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply Plan (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "清空计划" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "收起计划侧栏" }));
    expect(useJustGitStore.getState().planSidebarOpen).toBe(false);
  });

  it("renders queued steps with simulation badges, reorders, removes, and applies", async () => {
    const op1 = {
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "branchCreate" as const, name: "feat/a", startPoint: "main" },
    };
    const op2 = {
      id: "op-2",
      worktreePath: "/repo",
      kind: { type: "branchDelete" as const, branch: "feat/old", force: false },
    };
    useJustGitStore.setState({
      planQueue: [op1, op2],
      simulation: {
        fingerprint: { branchHeads: {}, worktreeStatuses: {} },
        canApply: true,
        virtualCommits: [],
        virtualRefs: {},
        steps: [
          {
            opId: "op-1",
            status: "ready",
            message: {
              code: "sim.branch.created",
              params: { name: "feat/a", startPoint: "main" },
            },
            predictedConflicts: [],
            diffSummary: [],
            explanation: {
              title: {
                code: "cli.branchCreate.title",
                params: { name: "feat/a" },
              },
              consequence: {
                code: "cli.branchCreate.consequence",
                params: { name: "feat/a", startPoint: "main" },
              },
              reversibility: "safe",
              commands: [],
            },
          },
          {
            opId: "op-2",
            status: "warning",
            message: {
              code: "sim.branchDelete.warning",
              params: { branch: "feat/old" },
            },
            predictedConflicts: ["conflict.txt"],
            diffSummary: [],
            explanation: {
              title: {
                code: "cli.branchDelete.title",
                params: { branch: "feat/old" },
              },
              consequence: {
                code: "cli.branchDelete.consequenceForce",
                params: { branch: "feat/old" },
              },
              reversibility: "safe",
              commands: [],
            },
          },
        ],
      },
    });
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(emptySnapshot(), { sessionId: "s1", totalSteps: 2 })
    );

    render(<PlanSidebar />);
    expect(screen.getByText(/创建 Branch `feat\/a`/)).toBeInTheDocument();
    expect(screen.getByText("预计成功")).toBeInTheDocument();
    expect(screen.getByText("有风险")).toBeInTheDocument();
    expect(screen.getByText(/预测冲突文件: conflict.txt/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下移第 1 步" }));
    expect(useJustGitStore.getState().planQueue.map((o) => o.id)).toEqual([
      "op-2",
      "op-1",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "删除第 1 步" }));
    expect(useJustGitStore.getState().planQueue.map((o) => o.id)).toEqual([
      "op-1",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Apply Plan (1)" }));
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
  });

  it("shows cherry-pick commit order, edited message, and simulation warnings", () => {
    useJustGitStore.setState({
      planQueue: [
        {
          id: "cp-1",
          worktreePath: "/repo",
          kind: {
            type: "cherryPick",
            commits: ["bbbb2222", "cccc3333"],
            targetBranch: "main",
            mainlineParent: null,
            noCommit: false,
            message: "feat: picked",
            keepEmpty: false,
          },
        },
      ],
      simulation: {
        fingerprint: { branchHeads: {}, worktreeStatuses: {} },
        canApply: true,
        virtualCommits: [],
        virtualRefs: {},
        steps: [
          {
            opId: "cp-1",
            status: "warning",
            message: {
              code: "sim.cherryPick.ready",
              params: { count: "2", targetBranch: "main", files: "2" },
            },
            warnings: [
              { code: "sim.cherryPick.gapWarning", params: { count: "1" } },
              { code: "sim.cherryPick.emptySkipped", params: { count: "1" } },
            ],
            predictedConflicts: [],
            diffSummary: [],
            explanation: {
              title: { code: "cli.cherryPick.title", params: { count: "2", target: "main" } },
              consequence: { code: "cli.cherryPick.consequence", params: { target: "main" } },
              reversibility: "safe",
              commands: [],
            },
          },
        ],
      },
    });
    render(<PlanSidebar />);

    expect(screen.getByText(/提交顺序：bbbb222 → cccc333/)).toBeInTheDocument();
    expect(screen.getByText(/feat: picked/)).toBeInTheDocument();
    expect(screen.getByText("提示")).toBeInTheDocument();
    expect(screen.getByText(/执行时将跳过（空提交）/)).toBeInTheDocument();
    expect(screen.getByText(/可能存在依赖遗漏/)).toBeInTheDocument();
  });
});
