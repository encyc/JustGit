import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CherryPickModal } from "../components/CherryPickModal";
import { CherryPickResultDialog } from "../components/CherryPickResultDialog";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type {
  CherryPickAnalysis,
  RepoSnapshot,
  SimulationResult,
} from "../types/git";
import { planOutcome } from "./helpers";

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
  analyzeCherryPick: vi.fn(),
  findCherryPickEquivalents: vi.fn(),
}));

function makeSnapshot(): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [
      {
        path: "/repo",
        headOid: "1111111",
        branch: "main",
        isMain: true,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
      },
    ],
    branches: [
      { name: "main", headOid: "1111111", isCurrent: true, checkedOutIn: "/repo" },
      { name: "feat/a", headOid: "2222222", isCurrent: false },
    ],
    commits: [],
    activeStatus: {
      branch: "main",
      headOid: "1111111",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

const analysis: CherryPickAnalysis = {
  commits: [
    {
      hash: "cccc3333",
      shortHash: "cccc333",
      parents: [{ hash: "bbbb2222", shortHash: "bbbb222", subject: "feat: b", name: "feat/a~1" }],
      subject: "feat: c",
      author: "dev",
      date: "2026-12-15T10:00:00Z",
      inclusion: "notIncluded",
    },
    {
      hash: "bbbb2222",
      shortHash: "bbbb222",
      parents: [{ hash: "aaaa1111", shortHash: "aaaa111", subject: "init", name: "main" }],
      subject: "feat: b",
      author: "dev",
      date: "2026-12-15T09:00:00Z",
      inclusion: "notIncluded",
    },
    {
      hash: "aaaa1111",
      shortHash: "aaaa111",
      parents: [],
      subject: "init",
      author: "dev",
      date: "2026-12-15T08:00:00Z",
      inclusion: "alreadyIncluded",
    },
  ],
  applyOrder: ["bbbb2222", "cccc3333", "aaaa1111"],
};

function readyPreview(overrides: Partial<SimulationResult["steps"][number]> = {}): SimulationResult {
  return {
    fingerprint: { branchHeads: {}, worktreeStatuses: {} },
    virtualCommits: [],
    virtualRefs: {},
    canApply: true,
    steps: [
      {
        opId: "any",
        status: "ready",
        message: { code: "sim.cherryPick.ready", params: { count: "1", targetBranch: "main", files: "1" } },
        warnings: [],
        predictedConflicts: [],
        diffSummary: [],
        explanation: {
          title: { code: "cli.cherryPick.title", params: { count: "1", target: "main" } },
          consequence: { code: "cli.cherryPick.consequence", params: { target: "main" } },
          reversibility: "safe",
          commands: [
            {
              program: "git",
              args: ["cherry-pick", "bbbb2222"],
              display: "git cherry-pick bbbb2222",
              summary: { code: "cli.cherryPick.summary" },
              flags: [],
            },
          ],
        },
        ...overrides,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.analyzeCherryPick).mockResolvedValue(analysis);
  vi.mocked(tauriApi.findCherryPickEquivalents).mockResolvedValue([]);
  vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readyPreview());
  vi.mocked(tauriApi.fetchCommitFiles).mockResolvedValue([{ path: "a.txt", status: "M" }]);
  vi.mocked(tauriApi.applyPlan).mockResolvedValue(planOutcome(makeSnapshot(), { sessionId: "s" }));
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: makeSnapshot(),
    planQueue: [],
    simulation: null,
    execution: null,
    errorBanner: null,
    staleWarning: null,
    toast: null,
    cherryPickResult: null,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "system", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("CherryPickModal", () => {
  it("lists the source branch commits, marks included ones, and defaults to none selected", async () => {
    render(<CherryPickModal isOpen onClose={() => {}} initialSourceBranch="feat/a" />);

    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));
    expect(tauriApi.analyzeCherryPick).toHaveBeenCalledWith(
      "/repo",
      { mode: "branch", reference: "feat/a" },
      "main"
    );
    const checkboxes = screen.getAllByTestId("cherry-pick-checkbox") as HTMLInputElement[];
    expect(checkboxes.every((c) => !c.checked)).toBe(true);
    expect(screen.getByText("已包含")).toBeInTheDocument();
    // patch-id pass runs after the list loads over not-included commits only
    await waitFor(() =>
      expect(tauriApi.findCherryPickEquivalents).toHaveBeenCalledWith(
        "/repo",
        "main",
        ["cccc3333", "bbbb2222"]
      )
    );
  });

  it("filters by search, supports select all / clear, and builds the op in apply order", async () => {
    const onClose = vi.fn();
    render(<CherryPickModal isOpen onClose={onClose} initialSourceBranch="feat/a" />);
    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));

    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    // included commit is not selected by select all
    expect(screen.getByTestId("cherry-pick-order")).toHaveTextContent("已选 2 个提交");
    // apply order is oldest first: b before c
    expect(screen.getByTestId("cherry-pick-order")).toHaveTextContent("1. bbbb222");
    expect(screen.getByTestId("cherry-pick-order")).toHaveTextContent("2. cccc333");

    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [
          expect.objectContaining({
            kind: expect.objectContaining({
              type: "cherryPick",
              commits: ["bbbb2222", "cccc3333"],
              targetBranch: "main",
            }),
          }),
        ]
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "取消全选" }));
    expect(screen.queryByTestId("cherry-pick-order")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索提交"), { target: { value: "c" } });
    // only "feat: c" matches
    expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("cherry-pick-checkbox"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [
          expect.objectContaining({
            kind: expect.objectContaining({ commits: ["cccc3333"] }),
          }),
        ]
      )
    );
  });

  it("applies the cherry-pick operation with options and closes", async () => {
    const onClose = vi.fn();
    render(<CherryPickModal isOpen onClose={onClose} initialSourceBranch="feat/a" />);
    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));

    fireEvent.click(screen.getByLabelText("选择提交：feat: b"));
    fireEvent.click(screen.getByLabelText(/No Commit/));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "立即 Apply" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));

    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    const appliedOps = vi.mocked(tauriApi.applyPlan).mock.calls[0][2];
    expect(appliedOps).toHaveLength(1);
    expect(appliedOps[0].kind).toMatchObject({
      type: "cherryPick",
      commits: ["bbbb2222"],
      targetBranch: "main",
      noCommit: true,
      keepEmpty: false,
      message: null,
      mainlineParent: null,
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("requires a mainline parent for a merge commit and sends -m through the op", async () => {
    const mergeCommit = {
      hash: "dddd4444",
      shortHash: "dddd444",
      parents: [
        { hash: "bbbb2222", shortHash: "bbbb222", subject: "feat: b", name: "main" },
        { hash: "eeee5555", shortHash: "eeee555", subject: "side work", name: "side" },
      ],
      subject: "Merge side",
      author: "dev",
      date: "2026-12-15T11:00:00Z",
      inclusion: "notIncluded" as const,
    };
    vi.mocked(tauriApi.analyzeCherryPick).mockResolvedValue({
      commits: [mergeCommit],
      applyOrder: [mergeCommit.hash],
    });
    render(
      <CherryPickModal
        isOpen
        onClose={() => {}}
        initialCommits={["dddd4444"]}
      />
    );

    await waitFor(() => expect(screen.getByTestId("cherry-pick-mainline")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "立即 Apply" })).toBeDisabled();

    fireEvent.click(screen.getByText("Parent 2"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "立即 Apply" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "立即 Apply" }));
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    expect(vi.mocked(tauriApi.applyPlan).mock.calls[0][2][0].kind).toMatchObject({
      type: "cherryPick",
      commits: ["dddd4444"],
      mainlineParent: 2,
    });
  });

  it("enables editing the message only for one commit, and passes the edited message", async () => {
    render(<CherryPickModal isOpen onClose={() => {}} initialSourceBranch="feat/a" />);
    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));
    const editBox = () =>
      screen.getByLabelText("编辑提交信息（Edit Commit Message）") as HTMLInputElement;
    expect(editBox()).toBeDisabled();

    fireEvent.click(screen.getByLabelText("选择提交：feat: b"));
    expect(editBox()).toBeEnabled();
    fireEvent.click(editBox());
    const input = screen.getByPlaceholderText("Cherry-pick 后的新 Commit 提交说明…");
    expect(input).toHaveValue("feat: b");
    fireEvent.change(input, { target: { value: "feat: b (picked)" } });
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith(
        "/repo",
        [
          expect.objectContaining({
            kind: expect.objectContaining({ message: "feat: b (picked)" }),
          }),
        ]
      )
    );

    // a second commit disables the editor again
    fireEvent.click(screen.getByLabelText("选择提交：feat: c"));
    expect(editBox()).toBeDisabled();
    expect(editBox()).not.toBeChecked();
  });

  it("shows simulation warnings and predicted conflicts in the preview", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(
      readyPreview({
        status: "conflictPredicted",
        message: {
          code: "sim.cherryPick.conflicts",
          params: { hash: "bbbb222", subject: "feat: b", count: "1" },
        },
        warnings: [
          { code: "sim.cherryPick.gapWarning", params: { count: "1" } },
          { code: "sim.cherryPick.emptySkipped", params: { count: "1" } },
        ],
        predictedConflicts: ["a.txt"],
      })
    );
    render(<CherryPickModal isOpen onClose={() => {}} initialSourceBranch="feat/a" />);
    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));
    fireEvent.click(screen.getByLabelText("选择提交：feat: b"));

    await waitFor(() =>
      expect(screen.getByTestId("cherry-pick-preview")).toHaveTextContent("预测冲突文件：a.txt")
    );
    expect(screen.getByTestId("cherry-pick-preview")).toHaveTextContent("提示");
    expect(screen.getByTestId("cherry-pick-preview")).toHaveTextContent("执行时将跳过（空提交）");
    expect(screen.getByTestId("cherry-pick-preview")).toHaveTextContent("可能存在依赖遗漏");
    expect(screen.getByTestId("cherry-pick-preview")).toHaveTextContent("预计冲突");
  });

  it("lets the user prepend a branch switch when the target is not checked out", async () => {
    const snap = makeSnapshot();
    snap.branches[1].checkedOutIn = null;
    useJustGitStore.setState({ snapshot: snap });
    render(
      <CherryPickModal isOpen onClose={() => {}} initialSourceBranch="feat/a" initialTargetBranch="feat/a" />
    );
    await waitFor(() => expect(screen.getAllByTestId("cherry-pick-row")).toHaveLength(3));
    fireEvent.click(screen.getByLabelText("选择提交：feat: b"));
    await waitFor(() =>
      expect(screen.getByText(/前置一个 Branch Switch 步骤/)).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: "前置切分支步骤" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "前置切分支步骤" }));
    await waitFor(() => expect(tauriApi.applyPlan).toHaveBeenCalled());
    const appliedOps = vi.mocked(tauriApi.applyPlan).mock.calls[0][2];
    expect(appliedOps).toHaveLength(2);
    expect(appliedOps[0].kind).toEqual({ type: "branchSwitch", branch: "feat/a" });
    expect(appliedOps[1].kind).toMatchObject({ type: "cherryPick", targetBranch: "feat/a" });
  });
});

describe("CherryPickResultDialog", () => {
  it("shows old → new hash mapping, skipped commits, and dismisses", () => {
    useJustGitStore.setState({
      cherryPickResult: {
        target: "main",
        commits: [
          {
            hash: "aaaaaaaaaaaaaaaa",
            subject: "feat: a",
            status: "applied",
            newHash: "1111111111111111",
          },
          {
            hash: "bbbbbbbbbbbbbbbb",
            subject: "feat: b",
            status: "skipped",
            newHash: null,
          },
        ],
      },
    });
    render(<CherryPickResultDialog />);

    expect(screen.getByTestId("cherry-pick-result")).toBeInTheDocument();
    expect(screen.getByText("目标分支：main")).toBeInTheDocument();
    expect(screen.getByText(/已应用 1 \/ 2 个提交/)).toBeInTheDocument();
    expect(screen.getByText(/跳过 1 个空提交/)).toBeInTheDocument();
    const rows = screen.getAllByTestId("cherry-pick-result-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("aaaaaaa");
    expect(rows[0]).toHaveTextContent("1111111");
    expect(rows[1]).toHaveTextContent("已跳过");

    const closeButtons = screen.getAllByRole("button", { name: "关闭" });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(useJustGitStore.getState().cherryPickResult).toBeNull();
  });
});
