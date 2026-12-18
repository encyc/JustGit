import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { InteractiveRebaseModal } from "../components/InteractiveRebaseModal";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  fetchRebaseSteps: vi.fn(async () => []),
  simulatePlan: vi.fn(),
  applyPlan: vi.fn(),
}));

function snapshotWithBranches() {
  return {
    repoPath: "/repo",
    repoId: "repo",
    commonDir: "/repo/.git",
    worktrees: [],
    branches: [
      {
        name: "main",
        headOid: "aaa1111",
        isCurrent: false,
        upstream: null,
        checkedOutIn: null,
      },
      {
        name: "feat",
        headOid: "ddd4444",
        isCurrent: true,
        upstream: null,
        checkedOutIn: null,
      },
    ],
    commits: [],
    activeStatus: {
      branch: "feat",
      headOid: "ddd4444",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none" as const,
    },
    recovery: null,
    remotes: [],
    remoteBranches: [],
    stashes: [],
    tags: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: snapshotWithBranches(),
    settings: DEFAULT_SETTINGS,
  });
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
    fingerprint: { branchHeads: {}, worktreeStatuses: {} },
    steps: [],
    virtualCommits: [],
    virtualRefs: {},
    canApply: true,
  });
  vi.mocked(tauriApi.applyPlan).mockResolvedValue({} as never);
});

describe("InteractiveRebaseModal", () => {
  it("lists the range's commits, edits actions, and runs the todo", async () => {
    vi.mocked(tauriApi.fetchRebaseSteps).mockResolvedValue([
      {
        hash: "bbb2222",
        shortHash: "bbb2222",
        parents: ["aaa1111"],
        message: "second",
        author: "dev",
        date: "2026-12-17T00:00:00Z",
        refs: [],
      },
      {
        hash: "ccc3333",
        shortHash: "ccc3333",
        parents: ["bbb2222"],
        message: "third",
        author: "dev",
        date: "2026-12-17T00:01:00Z",
        refs: [],
      },
    ]);
    render(<InteractiveRebaseModal isOpen onClose={() => {}} />);

    const rows = await screen.findAllByTestId("rebaseI-row");
    expect(rows).toHaveLength(2);

    // drop the second commit
    fireEvent.change(screen.getByTestId("rebaseI-action-1"), {
      target: { value: "drop" },
    });
    fireEvent.click(screen.getByTestId("rebaseI-submit"));

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "rebaseInteractive",
            upstream: "main",
            steps: [
              { action: "pick", hash: "bbb2222" },
              { action: "drop", hash: "ccc3333" },
            ],
          },
        }),
      ]),
    );
  });

  it("requires a message for a reword step", async () => {
    vi.mocked(tauriApi.fetchRebaseSteps).mockResolvedValue([
      {
        hash: "bbb2222",
        shortHash: "bbb2222",
        parents: ["aaa1111"],
        message: "second",
        author: "dev",
        date: "2026-12-17T00:00:00Z",
        refs: [],
      },
    ]);
    render(<InteractiveRebaseModal isOpen onClose={() => {}} />);

    await screen.findByTestId("rebaseI-row");
    fireEvent.change(screen.getByTestId("rebaseI-action-0"), {
      target: { value: "reword" },
    });
    const message = screen.getByTestId("rebaseI-message-0");
    expect(message).toHaveValue("second");
    // clearing the message disables the run button
    fireEvent.change(message, { target: { value: "   " } });
    expect(screen.getByTestId("rebaseI-submit")).toBeDisabled();
  });
});
