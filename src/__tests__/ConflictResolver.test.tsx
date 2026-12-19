import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { ConflictResolver } from "../components/ConflictResolver";
import { defaultPaneWidths, useJustGitStore } from "../store/useJustGitStore";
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
  fetchRemoteUrls: vi.fn(async () => []),
  fetchRecentCommitMessages: vi.fn(async () => []),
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
      }),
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

  it("shows a back-to-workspace button once all conflicts are resolved", async () => {
    vi.mocked(tauriApi.getConflicts).mockResolvedValueOnce([]);
    vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValueOnce(emptySnapshot());
    render(<ConflictResolver />);

    const backBtn = await screen.findByTestId("conflict-back-workspace");
    fireEvent.click(backBtn);

    await waitFor(() => {
      expect(useJustGitStore.getState().execution).toBeNull();
    });
  });

  it("derives conflict guidance from the actual hunk choices", async () => {
    vi.mocked(tauriApi.getConflictStages).mockResolvedValueOnce({
      path: "auth.ts",
      base: "const v = 1;",
      current: "const v = 2; // current",
      incoming: "const v = 3; // incoming",
      working:
        "const a = 0;\n<<<<<<< HEAD\nconst v = 2; // current\n=======\nconst v = 3; // incoming\n>>>>>>> feat/x\nconst b = 9;",
      isDeleteConflict: false,
    });
    render(<ConflictResolver />);

    const card = await screen.findByTestId("conflict-hunk-card");
    expect(screen.getByTestId("conflict-guide")).toHaveAttribute("data-step", "choose");
    fireEvent.click(within(card).getByRole("button", { name: "Accept Incoming" }));
    expect(screen.getByTestId("conflict-guide")).toHaveAttribute("data-step", "resolve");
    expect(screen.getByTestId("conflict-guide")).toHaveTextContent("Result 已准备好");
  });

  it("refuses silent overwrite of a manually edited Result and lets the user rebuild explicitly", async () => {
    vi.mocked(tauriApi.getConflictStages).mockResolvedValueOnce({
      path: "auth.ts",
      base: "const v = 1;",
      current: "const v = 2; // current",
      incoming: "const v = 3; // incoming",
      working:
        "const a = 0;\n<<<<<<< HEAD\nconst v = 2; // current\n=======\nconst v = 3; // incoming\n>>>>>>> feat/x\nconst b = 9;",
      isDeleteConflict: false,
    });
    render(<ConflictResolver />);

    await screen.findByTestId("conflict-hunk-card");
    fireEvent.click(screen.getByRole("button", { name: "源码编辑" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "manual result" } });
    fireEvent.click(screen.getByRole("button", { name: "冲突块" }));

    expect(screen.getByTestId("manual-result-banner")).toBeInTheDocument();
    const card = screen.getByTestId("conflict-hunk-card");
    expect(within(card).getByRole("button", { name: "Accept Incoming" })).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Accept Current" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "改用块选择（丢弃手动编辑）" }));
    expect(screen.queryByTestId("manual-result-banner")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Accept Incoming" })).toBeEnabled();
  });

  it("resizes the file list from its divider and resolves inline conflict hunks", async () => {
    useJustGitStore.setState({ paneWidths: defaultPaneWidths() });
    vi.mocked(tauriApi.getConflictStages).mockResolvedValueOnce({
      path: "auth.ts",
      base: "const v = 1;",
      current: "const v = 2; // current",
      incoming: "const v = 3; // incoming",
      working:
        "const a = 0;\n<<<<<<< HEAD\nconst v = 2; // current\n=======\nconst v = 3; // incoming\n>>>>>>> feat/x\nconst b = 9;",
      isDeleteConflict: false,
    });
    render(<ConflictResolver />);

    await screen.findByTestId("conflict-hunk-card");
    const fileList = screen.getByText("冲突文件列表").closest("[style]");
    expect(fileList).toHaveStyle({ width: "224px" });
    dragSeparator(screen.getByRole("separator", { name: /拖动调整冲突文件列表宽度/ }), 224, 304);
    expect(useJustGitStore.getState().paneWidths.conflictFiles).toBe(304);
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
      "Cherry-pick 进度：1 / 3",
    );
    expect(screen.getByTestId("cherry-pick-conflict-progress")).toHaveTextContent("目标分支：main");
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
