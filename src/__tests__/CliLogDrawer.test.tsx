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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue(logs);
  useJustGitStore.setState({
    cliLogs: logs,
    cliLogExpanded: false,
    repoPath: "/repo",
  });
});

describe("CliLogDrawer", () => {
  it("starts collapsed as a single 34px strip showing the latest command", () => {
    render(<CliLogDrawer />);
    const drawer = screen.getByTestId("cli-drawer");
    expect(drawer).toHaveStyle({ height: "34px" });
    expect(screen.getByRole("button", { name: /展开日志/ })).toBeInTheDocument();
    expect(screen.getByText("git merge --no-ff feat/a")).toBeInTheDocument();
    expect(screen.getByText(translate("zh-CN", "exec.log.merge"))).toBeInTheDocument();
    expect(screen.queryByText("命令学习日志 (2)")).not.toBeInTheDocument();
    expect(screen.queryByText("git commit -m wip")).not.toBeInTheDocument();
  });

  it("expands to show the searchable command learning log", async () => {
    render(<CliLogDrawer />);
    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));

    await waitFor(() => expect(tauriApi.queryCliLogs).toHaveBeenCalled());
    expect(screen.getByTestId("cli-drawer")).toHaveStyle({ height: "220px" });
    expect(screen.getByRole("button", { name: /收起日志/ })).toBeInTheDocument();
    expect(screen.getByText("命令学习日志 (2)")).toBeInTheDocument();
    expect(screen.getAllByText("git merge --no-ff feat/a")).toHaveLength(2);
    expect(await screen.findByText("git commit -m wip")).toBeInTheDocument();

    const search = screen.getByPlaceholderText("搜索历史 Git 命令...");
    fireEvent.change(search, { target: { value: "wip" } });
    expect(screen.getAllByText("git merge --no-ff feat/a")).toHaveLength(1);
    expect(screen.getByText("git commit -m wip")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /收起日志/ }));
    expect(screen.getByTestId("cli-drawer")).toHaveStyle({ height: "34px" });

    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));
    await waitFor(() => {
      const calls = vi.mocked(tauriApi.queryCliLogs).mock.calls;
      expect(calls[calls.length - 1]?.[1]).toBeNull();
    });
  });

  it("shows the empty hint when there are no executed commands", () => {
    useJustGitStore.setState({ cliLogs: [] });
    render(<CliLogDrawer />);
    expect(screen.getByText(translate("zh-CN", "cli.noCommand"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /展开日志/ }));
    expect(screen.getByText(translate("zh-CN", "cli.historyEmpty"))).toBeInTheDocument();
  });
});
