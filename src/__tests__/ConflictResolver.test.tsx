import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConflictResolver } from "../components/ConflictResolver";
import { useJustGitStore, defaultPaneWidths } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import { dragSeparator, emptySnapshot, planOutcome, textContentIs } from "./helpers";

vi.mock("../api/tauri", () => ({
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
  pickRepositoryFolder: vi.fn(),
}));

describe("ConflictResolver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      execution: {
        sessionId: "sess-1",
        state: "conflictPaused",
        currentIndex: 0,
        totalSteps: 2,
        activeWorktree: "/repo",
        conflictedFiles: ["auth.ts"],
        warnings: [],
      },
    });
    vi.mocked(tauriApi.getConflicts).mockResolvedValue([
      { path: "auth.ts", indexStatus: "U", worktreeStatus: "U" },
    ]);
    vi.mocked(tauriApi.getConflictStages).mockResolvedValue({
      path: "auth.ts",
      base: "const v = 1;",
      current: "const v = 2; // current",
      incoming: "const v = 3; // incoming",
      working: "<<<",
      isDeleteConflict: false,
    });
    vi.mocked(tauriApi.resolveConflictFile).mockResolvedValue(undefined);
    vi.mocked(tauriApi.rollbackWholePlan).mockResolvedValue(
      planOutcome(emptySnapshot(), {
        sessionId: "sess-1",
        state: "aborted",
        totalSteps: 2,
      })
    );
  });

  it("displays 3-way stages, resolves via Accept Incoming + Mark as Resolved, and confirms rollback", async () => {
    render(<ConflictResolver />);

    await waitFor(() => {
      expect(screen.getByText(textContentIs("const v = 2; // current"))).toBeInTheDocument();
      expect(screen.getByText(textContentIs("const v = 3; // incoming"))).toBeInTheDocument();
    });

    const continueBtn = screen.getByRole("button", { name: /Continue/ });
    expect(continueBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Accept Incoming" }));
    vi.mocked(tauriApi.getConflicts).mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: "Mark as Resolved" }));

    await waitFor(() => {
      expect(tauriApi.resolveConflictFile).toHaveBeenCalledWith("/repo", "auth.ts", {
        type: "keepContent",
        content: "const v = 3; // incoming",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "回滚整个计划" }));
    expect(screen.getByText(/确认回滚整个本次 Apply 计划/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认回滚" }));

    await waitFor(() => {
      expect(tauriApi.rollbackWholePlan).toHaveBeenCalledWith("/repo", "/repo");
    });
  });

  it("toggles the left sidebar from its header and docks the switcher when collapsed", () => {
    useJustGitStore.setState({ sidebarOpen: true });
    render(<ConflictResolver />);

    expect(screen.queryByTestId("project-switcher")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "收起左侧栏" }));
    expect(useJustGitStore.getState().sidebarOpen).toBe(false);
    expect(screen.getByTestId("project-switcher")).toHaveTextContent("repo");

    fireEvent.click(screen.getByRole("button", { name: "展开左侧栏" }));
    expect(useJustGitStore.getState().sidebarOpen).toBe(true);
    expect(screen.queryByTestId("project-switcher")).not.toBeInTheDocument();
  });

  it("resizes the file list and the stage columns from their dividers", async () => {
    useJustGitStore.setState({ paneWidths: defaultPaneWidths() });
    render(<ConflictResolver />);
    await screen.findByText(textContentIs("const v = 2; // current"));

    const fileList = screen.getByText("冲突文件列表").closest("[style]");
    expect(fileList).toHaveStyle({ width: "224px" });
    dragSeparator(
      screen.getByRole("separator", { name: /拖动调整冲突文件列表宽度/ }),
      224,
      304
    );
    expect(useJustGitStore.getState().paneWidths.conflictFiles).toBe(304);

    // Stage columns keep a share of the row: 128px of jsdom's 1024px fallback
    // is an eighth more of it.
    dragSeparator(
      screen.getByRole("separator", { name: /拖动调整 Base 列宽度/ }),
      100,
      228
    );
    expect(useJustGitStore.getState().paneWidths.conflictBase).toBeCloseTo(
      1 / 3 + 0.125,
      4
    );
    expect(
      screen.getByRole("separator", { name: /拖动调整 Current 列宽度/ })
    ).toBeInTheDocument();
  });

  it("shows cherry-pick progress and reloads when the conflicted files change", async () => {
    useJustGitStore.setState({
      execution: {
        sessionId: "sess-1",
        state: "conflictPaused",
        currentIndex: 0,
        totalSteps: 1,
        activeWorktree: "/repo",
        conflictedFiles: ["auth.ts"],
        warnings: [],
        cherryPickTarget: "main",
        cherryPickProgress: [
          { hash: "aaaaaaa1", subject: "pick one", status: "applied", newHash: "1111111" },
          { hash: "bbbbbbb2", subject: "pick two", status: "conflicted", newHash: null },
          { hash: "ccccccc3", subject: "pick three", status: "pending", newHash: null },
        ],
      },
    });
    render(<ConflictResolver />);
    await waitFor(() => expect(tauriApi.getConflicts).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("cherry-pick-conflict-progress")).toHaveTextContent(
      "Cherry-pick 进度：1 / 3"
    );
    expect(screen.getByTestId("cherry-pick-conflict-progress")).toHaveTextContent(
      "目标分支：main"
    );
    const rows = screen.getAllByTestId("cherry-pick-conflict-row");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("已完成");
    expect(rows[1]).toHaveTextContent("冲突");
    expect(rows[2]).toHaveTextContent("待执行");

    // Same journal step, next commit's conflict: the file list changes.
    vi.mocked(tauriApi.getConflicts).mockResolvedValue([
      { path: "other.ts", indexStatus: "U", worktreeStatus: "U" },
    ]);
    useJustGitStore.setState({
      execution: {
        sessionId: "sess-1",
        state: "conflictPaused",
        currentIndex: 0,
        totalSteps: 1,
        activeWorktree: "/repo",
        conflictedFiles: ["other.ts"],
        warnings: [],
        cherryPickTarget: "main",
        cherryPickProgress: [
          { hash: "aaaaaaa1", subject: "pick one", status: "applied", newHash: "1111111" },
          { hash: "bbbbbbb2", subject: "pick two", status: "conflicted", newHash: null },
          { hash: "ccccccc3", subject: "pick three", status: "pending", newHash: null },
        ],
      },
    });
    await waitFor(() => expect(tauriApi.getConflicts).toHaveBeenCalledTimes(2));
  });

  it("reloads conflicts when currentIndex advances on same worktreePath", async () => {
    render(<ConflictResolver />);
    await waitFor(() => expect(tauriApi.getConflicts).toHaveBeenCalledTimes(1));

    useJustGitStore.setState({
      execution: {
        sessionId: "sess-1",
        state: "conflictPaused",
        currentIndex: 1,
        totalSteps: 2,
        activeWorktree: "/repo",
        conflictedFiles: ["b.ts"],
        warnings: [],
      },
    });

    await waitFor(() => expect(tauriApi.getConflicts).toHaveBeenCalledTimes(2));
  });
});
