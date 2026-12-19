import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FilePreviewPane } from "../components/FilePreviewPane";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import type { RepoSnapshot } from "../types/git";
import { textContentIs } from "./helpers";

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
      />,
    );

    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "commit", hash: "bbb2222", path: "doc.md" },
        "/repo",
      ),
    );
    expect(await screen.findByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(screen.queryByTestId("blame-toggle")).not.toBeInTheDocument();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    const codeBlock = screen.getByText(textContentIs("const x = 1;"), {
      selector: "pre code",
    });
    expect(codeBlock).toBeInTheDocument();
    // The fence tag names the grammar, so the block is tokenized.
    expect(codeBlock.querySelector(".hljs-keyword")).toHaveTextContent("const");
    expect(screen.getByRole("link", { name: "link" })).toHaveAttribute(
      "href",
      "https://example.com",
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
    const { rerender } = render(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "wip", path: "data.json" },
        "/repo",
      ),
    );
    expect(await screen.findByText(textContentIs('"b": 1,'))).toBeInTheDocument();

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "name,value\nalpha,1\nbeta,2\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "table.csv" },
    });
    rerender(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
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
    const { rerender } = render(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    expect(await screen.findByText("二进制文件暂不支持预览。")).toBeInTheDocument();

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: false,
      binary: false,
      content: null,
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "deleted.ts" },
    });
    rerender(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    expect(await screen.findByText(/当前版本中找不到该文件/)).toBeInTheDocument();
  });
  it("renders image previews from a data URL and zooms from the fitted size", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      image: { mimeType: "image/png", dataUrl: "data:image/png;base64,AAAA" },
      imageTooLarge: false,
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "assets/logo.png" },
    });
    render(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );

    const img = await screen.findByTestId("preview-image");
    expect(img).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(img).toHaveAttribute("alt", "logo.png");
    expect(screen.queryByText("二进制文件暂不支持预览。")).not.toBeInTheDocument();
    expect(screen.queryByTestId("blame-toggle")).not.toBeInTheDocument();

    Object.defineProperty(img, "naturalWidth", { value: 400, configurable: true });
    fireEvent.load(img);
    fireEvent.click(screen.getByLabelText("放大预览"));
    expect(img).toHaveStyle({ width: "440px" });
  });
  it("explains oversized and unreadable images", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      imageTooLarge: true,
    });
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "ccc3333", path: "huge.png" },
    });
    const { rerender } = render(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    expect(await screen.findByText("图片过大，无法预览。")).toBeInTheDocument();

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      image: { mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" },
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "broken.jpg" },
    });
    rerender(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    fireEvent.error(await screen.findByTestId("preview-image"));
    expect(await screen.findByText("图片无法显示。")).toBeInTheDocument();
  });
  it("highlights source files by extension and leaves unknown types plain", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "const x = 1;\nfunction f(): number {\n  return x;\n}\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "src/app.ts" },
    });
    const { container } = render(
      <FilePreviewPane
        onClose={() => {}}
        scrollRef={paneRefs.scrollRef}
        contentRef={paneRefs.contentRef}
      />,
    );
    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "wip", path: "src/app.ts" },
        "/repo",
      ),
    );
    expect(await screen.findByText(textContentIs("const x = 1;"))).toBeInTheDocument();
    const keywords = container.querySelectorAll(".hljs-keyword");
    expect(keywords.length).toBeGreaterThanOrEqual(2);
    expect(keywords[0]).toHaveTextContent("const");

    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "just a <plain> note\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "notes.txt" },
    });
    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "wip", path: "notes.txt" },
        "/repo",
      ),
    );
    expect(
      await screen.findByText((_c, el) => el?.textContent === "just a <plain> note"),
    ).toBeInTheDocument();
    expect(container.querySelector(".hljs-keyword")).toBeNull();
  });
});
