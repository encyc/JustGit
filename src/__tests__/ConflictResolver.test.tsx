import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConflictResolver } from "../components/ConflictResolver";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import { emptySnapshot, planOutcome } from "./helpers";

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
      expect(screen.getByText("const v = 2; // current")).toBeInTheDocument();
      expect(screen.getByText("const v = 3; // incoming")).toBeInTheDocument();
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
