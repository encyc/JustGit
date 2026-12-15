import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DiffViewer } from "../components/DiffViewer";
import { useJustGitStore } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getFileDiff: vi.fn(),
  getCommitFiles: vi.fn(),
  getCommitDiff: vi.fn(),
  getWorktreeFileContent: vi.fn(),
  getCommitFileContent: vi.fn(),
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
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

const snapshot: RepoSnapshot = {
  repoPath: "/repo",
  commonDir: "/repo/.git",
  worktrees: [],
  branches: [],
  commits: [],
  activeStatus: {
    branch: "main",
    headOid: "aaa1111",
    ahead: 0,
    behind: 0,
    files: [
      {
        path: "a.ts",
        indexStatus: ".",
        worktreeStatus: "M",
        untracked: false,
        unmerged: false,
      },
    ],
    hasConflicts: false,
    operationInProgress: "none",
  },
  recovery: null,
};

const sampleDiff =
  "@@ -1,2 +1,2 @@\n" +
  " const a = 1;\n" +
  "-const b = 2;\n" +
  "+const b = 3;\n";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.getFileDiff).mockResolvedValue(sampleDiff);
  vi.mocked(tauriApi.getCommitDiff).mockResolvedValue(sampleDiff);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot,
    selectedFile: null,
    settings: {
      version: 1,
      global: { theme: "light", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("DiffViewer", () => {
  it("shows placeholder until a file is selected", () => {
    render(<DiffViewer />);
    expect(screen.getByText("点击左侧文件查看 Diff")).toBeInTheDocument();
  });

  it("loads WIP diff, renders inline lines, and switches to side-by-side", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    await waitFor(() =>
      expect(tauriApi.getFileDiff).toHaveBeenCalledWith("/repo", "a.ts", false)
    );
    expect(await screen.findByText("const b = 3;")).toBeInTheDocument();
    expect(screen.getByText("const b = 2;")).toBeInTheDocument();
    expect(screen.getAllByTestId("diff-line").length).toBeGreaterThanOrEqual(3);

    fireEvent.click(screen.getByRole("button", { name: "Side by Side" }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("const b = 2;")).toBeInTheDocument();
    expect(screen.getByText("const b = 3;")).toBeInTheDocument();
  });

  it("loads commit diff via getCommitDiff", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
    });
    render(<DiffViewer />);
    await waitFor(() =>
      expect(tauriApi.getCommitDiff).toHaveBeenCalledWith(
        "/repo",
        "bbb2222cccc",
        "a.ts"
      )
    );
    expect(await screen.findByText("const a = 1;")).toBeInTheDocument();
  });

  it("switches between diff-only and whole-file context for WIP and commit diffs", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    expect(await screen.findByText("const b = 3;")).toBeInTheDocument();
    const diffOnly = screen.getByRole("button", { name: "仅 Diff 区域" });
    const whole = screen.getByRole("button", { name: "整个文件" });
    expect(diffOnly).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(whole);
    await waitFor(() =>
      expect(tauriApi.getFileDiff).toHaveBeenLastCalledWith(
        "/repo",
        "a.ts",
        false,
        true
      )
    );
    expect(whole).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(diffOnly);
    await waitFor(() =>
      expect(tauriApi.getFileDiff).toHaveBeenLastCalledWith(
        "/repo",
        "a.ts",
        false
      )
    );

    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
    });
    await waitFor(() =>
      expect(tauriApi.getCommitDiff).toHaveBeenLastCalledWith(
        "/repo",
        "bbb2222cccc",
        "a.ts"
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "整个文件" }));
    await waitFor(() =>
      expect(tauriApi.getCommitDiff).toHaveBeenLastCalledWith(
        "/repo",
        "bbb2222cccc",
        "a.ts",
        true
      )
    );
  });

  it("opens and closes the file preview pane for commit files", async () => {
    vi.mocked(tauriApi.getCommitFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "# Preview Title\n\nHello **world**\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.md" },
    });
    render(<DiffViewer />);
    expect(await screen.findByText("const b = 3;")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "预览" });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(tauriApi.getCommitFileContent).toHaveBeenCalledWith(
        "/repo",
        "bbb2222cccc",
        "a.md"
      )
    );
    expect(screen.getByTestId("file-preview-pane")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Preview Title" })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("关闭预览"));
    expect(screen.queryByTestId("file-preview-pane")).not.toBeInTheDocument();
  });

  it("handles binary and empty diffs", async () => {
    vi.mocked(tauriApi.getFileDiff).mockResolvedValue(
      "Binary files a/x.png and b/x.png differ\n"
    );
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    const { unmount } = render(<DiffViewer />);
    expect(
      await screen.findByText("二进制文件无法显示文本 Diff。")
    ).toBeInTheDocument();
    unmount();

    vi.mocked(tauriApi.getFileDiff).mockResolvedValue("");
    render(<DiffViewer />);
    expect(await screen.findByText("此文件没有文本差异。")).toBeInTheDocument();
  });

  it("renders backend error messages", async () => {
    vi.mocked(tauriApi.getFileDiff).mockRejectedValue({
      code: "git_command_failed",
      params: { code: "128" },
      detail: "boom",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    expect(
      await screen.findByText(/Git 命令执行失败 \(128\): boom/)
    ).toBeInTheDocument();
  });
});
