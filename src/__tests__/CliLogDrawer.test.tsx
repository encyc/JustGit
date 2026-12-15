import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CliLogDrawer } from "../components/CliLogDrawer";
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
}));

const logs = [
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
];

const simulation = {
  fingerprint: { branchHeads: {}, worktreeStatuses: {} },
  virtualCommits: [],
  virtualRefs: {},
  canApply: true,
  steps: [
    {
      opId: "op-1",
      status: "ready" as const,
      messageZh: "预计合并",
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        titleZh: "Merge（No-FF）",
        consequenceZh: "强制生成双父提交",
        reversibility: "safe" as const,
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
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue(logs);
  useJustGitStore.setState({
    simulation,
    cliLogs: logs,
    repoPath: "/repo",
  });
});

describe("CliLogDrawer", () => {
  it("starts collapsed as a single 34px strip showing the upcoming command", () => {
    render(<CliLogDrawer />);
    const drawer = screen.getByTestId("cli-drawer");
    expect(drawer).toHaveStyle({ height: "34px" });
    expect(screen.getByRole("button", { name: /展开日志/ })).toBeInTheDocument();
    expect(screen.getByText("git merge --no-ff feat/a")).toBeInTheDocument();
    expect(screen.getByText("强制生成合并提交")).toBeInTheDocument();
    expect(screen.queryByText("即将执行的命令 (1)")).not.toBeInTheDocument();
    expect(screen.queryByText(/禁止快进/)).not.toBeInTheDocument();
  });

  it("expands to show flag explanations and searchable command learning log", async () => {
    render(<CliLogDrawer />);
    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));

    expect(screen.getByTestId("cli-drawer")).toHaveStyle({ height: "220px" });
    expect(screen.getByRole("button", { name: /收起日志/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /即将执行的命令 \(1\)/ })).toBeInTheDocument();
    expect(screen.getAllByText("git merge --no-ff feat/a").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/禁止快进，保留分支轨迹/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /命令学习日志 \(2\)/ }));
    await waitFor(() => expect(tauriApi.queryCliLogs).toHaveBeenCalled());
    expect(await screen.findByText("git commit -m wip")).toBeInTheDocument();
    expect(screen.getAllByText("git merge --no-ff feat/a")).toHaveLength(2);

    const search = screen.getByPlaceholderText("搜索历史 Git 命令...");
    fireEvent.change(search, { target: { value: "wip" } });
    expect(screen.getAllByText("git merge --no-ff feat/a")).toHaveLength(1);
    expect(screen.getByText("git commit -m wip")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /收起日志/ }));
    expect(screen.getByTestId("cli-drawer")).toHaveStyle({ height: "34px" });
  });

  it("falls back to the most recent executed command when queue is empty", () => {
    useJustGitStore.setState({ simulation: null });
    render(<CliLogDrawer />);
    expect(screen.getByText("git merge --no-ff feat/a")).toBeInTheDocument();
    expect(screen.getByText("合并")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));
    expect(screen.getByRole("button", { name: /即将执行的命令 \(0\)/ })).toBeInTheDocument();
  });
});
