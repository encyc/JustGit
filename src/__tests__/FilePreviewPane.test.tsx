import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FilePreviewPane } from "../components/FilePreviewPane";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";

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
  queryCliLogs: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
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
        path: "data.json",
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

// The pane only borrows these boxes from the diff view, to scroll with it.
const paneRefs = {
  scrollRef: { current: null as HTMLDivElement | null },
  contentRef: { current: null as HTMLDivElement | null },
};

beforeEach(() => {
  vi.clearAllMocks();
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot,
    selectedFile: { source: "wip", path: "data.json" },
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "light", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("FilePreviewPane", () => {
  it("renders markdown for commit files and supports zoom/close", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content:
        "# Title\n\n**bold** and [link](https://example.com)\n\n- item 1\n- item 2\n\n```ts\nconst x = 1;\n```\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222", path: "doc.md" },
    });
    const onClose = vi.fn();
    render(
      <FilePreviewPane
        onClose={onClose}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />
    );

    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "commit", hash: "bbb2222", path: "doc.md" },
        "/repo"
      )
    );
    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "link" })).toHaveAttribute(
      "href",
      "https://example.com"
    );

    fireEvent.click(screen.getByLabelText("放大预览"));
    expect(screen.getByText("110%")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("重置缩放"));
    expect(screen.getByText("100%")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("关闭预览"));
    expect(onClose).toHaveBeenCalled();
  });

  it("pretty prints JSON and renders CSV as a table", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: '{"b":1,"a":2}',
    });
    const { rerender } = render(<FilePreviewPane onClose={() => {}} scrollRef={paneRefs.scrollRef} contentRef={paneRefs.contentRef} />);
    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "wip", path: "data.json" },
        "/repo"
      )
    );
    expect(await screen.findByText('"b": 1,')).toBeInTheDocument();

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "name,value\nalpha,1\nbeta,2\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "table.csv" },
    });
    rerender(<FilePreviewPane onClose={() => {}} scrollRef={paneRefs.scrollRef} contentRef={paneRefs.contentRef} />);
    expect(await screen.findByRole("columnheader", { name: "name" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "alpha" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "2" })).toBeInTheDocument();
  });

  it("shows binary and missing states", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
    });
    const { rerender } = render(<FilePreviewPane onClose={() => {}} scrollRef={paneRefs.scrollRef} contentRef={paneRefs.contentRef} />);
    expect(await screen.findByText("二进制文件暂不支持预览。")).toBeInTheDocument();

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: false,
      binary: false,
      content: null,
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "deleted.ts" },
    });
    rerender(<FilePreviewPane onClose={() => {}} scrollRef={paneRefs.scrollRef} contentRef={paneRefs.contentRef} />);
    expect(
      await screen.findByText(/当前版本中找不到该文件/)
    ).toBeInTheDocument();
  });
});
