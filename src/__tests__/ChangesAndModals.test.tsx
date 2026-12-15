import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChangesView } from "../components/ChangesView";
import { MergeModal } from "../components/GuidedModals";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getFileDiff: vi.fn().mockResolvedValue("+hello"),
  explainGitOperation: vi.fn(),
  simulatePlan: vi.fn().mockResolvedValue({
    fingerprint: { branchHeads: {}, worktreeStatuses: {} },
    steps: [],
    virtualCommits: [],
    virtualRefs: {},
    canApply: true,
  }),
  applyPlan: vi.fn(),
  getConflicts: vi.fn(),
  getConflictStages: vi.fn(),
  resolveConflictFile: vi.fn(),
  continuePlan: vi.fn(),
  abortCurrentStep: vi.fn(),
  rollbackWholePlan: vi.fn(),
  queryCliLogs: vi.fn(),
}));

describe("ChangesView & Guided Merge Modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useJustGitStore.setState({
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      planQueue: [],
      snapshot: {
        repoPath: "/repo",
        commonDir: "/repo/.git",
        worktrees: [
          {
            path: "/repo",
            headOid: "abc",
            branch: "main",
            isMain: true,
            isBare: false,
            isDirty: true,
            dirtyCount: 2,
          },
        ],
        branches: [
          { name: "main", headOid: "abc", isCurrent: true, checkedOutIn: "/repo" },
          { name: "feat/a", headOid: "def", isCurrent: false },
        ],
        commits: [],
        activeStatus: {
          branch: "main",
          headOid: "abc",
          ahead: 0,
          behind: 0,
          hasConflicts: false,
          operationInProgress: "none",
          files: [
            { path: "a.ts", indexStatus: ".", worktreeStatus: "M", untracked: false, unmerged: false },
            { path: "b.ts", indexStatus: "A", worktreeStatus: ".", untracked: false, unmerged: false },
          ],
        },
        recovery: null,
      },
    });
  });

  it("ChangesView stages virtually and queues commit without writing .git/index", () => {
    render(<ChangesView />);
    expect(screen.getByText("a.ts")).toBeInTheDocument();
    expect(screen.getByText("b.ts")).toBeInTheDocument();
    // b.ts was externally staged in indexStatus='A', so it is pre-checked with badge
    expect(screen.getByText("外部已暂存")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("选择 a.ts"));
    fireEvent.change(screen.getByPlaceholderText("输入 Commit 提交说明..."), {
      target: { value: "feat: update a and b" },
    });
    fireEvent.click(screen.getByRole("button", { name: "加入操作计划" }));

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "commit",
      files: ["b.ts", "a.ts"],
      message: "feat: update a and b",
    });
    expect(tauriApi.applyPlan).not.toHaveBeenCalled();
  });

  it("MergeModal shows 3 strategy cards with Chinese explanations and handles squash message", () => {
    const onClose = vi.fn();
    render(<MergeModal isOpen={true} onClose={onClose} />);

    expect(screen.getByText(/Fast-Forward/)).toBeInTheDocument();
    expect(screen.getByText(/No-FF/)).toBeInTheDocument();
    expect(screen.getByText(/Squash/)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Squash/));
    const msgInput = screen.getByPlaceholderText("填写 Squash 合并后的单一提交说明...");
    fireEvent.change(msgInput, { target: { value: "feat: squash feat/a" } });
    fireEvent.click(screen.getByRole("button", { name: "加入操作计划" }));

    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toMatchObject({
      type: "merge",
      strategy: "squash",
      squashMessage: "feat: squash feat/a",
    });
  });

  it("MergeModal initializes defaults when opened after snapshot loads", () => {
    useJustGitStore.setState({ snapshot: null });
    const { rerender } = render(<MergeModal isOpen={false} onClose={vi.fn()} />);

    useJustGitStore.setState({
      snapshot: {
        repoPath: "/repo",
        commonDir: "/repo/.git",
        worktrees: [],
        branches: [
          { name: "master", headOid: "1", isCurrent: true, checkedOutIn: "/repo" },
          { name: "feat/x", headOid: "2", isCurrent: false },
        ],
        commits: [],
        activeStatus: {
          branch: "master",
          headOid: "1",
          ahead: 0,
          behind: 0,
          files: [],
          hasConflicts: false,
          operationInProgress: "none",
        },
        recovery: null,
      },
    });
    rerender(<MergeModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "加入操作计划" }));
    expect(useJustGitStore.getState().planQueue).toHaveLength(1);
    expect(useJustGitStore.getState().planQueue[0].kind).toMatchObject({
      type: "merge",
      sourceBranch: "feat/x",
      targetBranch: "master",
    });
  });
});
