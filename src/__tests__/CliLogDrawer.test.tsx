import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CliLogDrawer } from "../components/CliLogDrawer";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import { translate } from "../i18n";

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

const logs = [
  {
    id: "l1",
    timestamp: "2026-12-15T10:00:00Z",
    repoPath: "/repo",
    opKind: "merge",
    summary: { code: "exec.log.merge" },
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
    summary: { code: "exec.log.commit" },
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
      message: { code: "sim.merge.clean", params: { targetBranch: "main", count: "2" } },
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        title: { code: "cli.merge.noff.title", params: { source: "feat/a", target: "main" } },
        consequence: { code: "cli.merge.noff.consequence", params: { source: "feat/a", target: "main" } },
        reversibility: "safe" as const,
        commands: [
          {
            program: "git",
            args: ["merge", "--no-ff", "feat/a"],
            display: "git merge --no-ff feat/a",
            summary: { code: "cli.merge.noff.summary" },
            flags: [{ flag: "--no-ff", meaning: { code: "cli.merge.noff.flag" } }],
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
    cliLogExpanded: false,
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
    expect(
      screen.getByText(translate("zh-CN", "cli.merge.noff.summary"))
    ).toBeInTheDocument();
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
    expect(screen.getByText("--no-ff")).toBeInTheDocument();
    expect(screen.getByText(/禁止快进/)).toBeInTheDocument();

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
    expect(screen.getByText(translate("zh-CN", "exec.log.merge"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));
    expect(screen.getByRole("button", { name: /即将执行的命令 \(0\)/ })).toBeInTheDocument();
  });
});
