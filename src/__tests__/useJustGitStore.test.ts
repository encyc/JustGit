import { describe, it, expect, vi, beforeEach } from "vitest";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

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
  queryCliLogs: vi.fn(),
}));

describe("useJustGitStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      planQueue: [],
      simulation: null,
      execution: null,
    });
  });

  it("queues operations and triggers debounced simulatePlan", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: true,
    });

    useJustGitStore.getState().addOperation({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "branchCreate", name: "feat/x", startPoint: "main" },
    });

    expect(useJustGitStore.getState().planQueue).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(tauriApi.simulatePlan).toHaveBeenCalledTimes(1);
  });
});
