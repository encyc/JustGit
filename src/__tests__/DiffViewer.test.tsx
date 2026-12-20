import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { DiffViewer } from "../components/DiffViewer";
import { DEFAULT_SETTINGS, defaultPaneWidths, useJustGitStore } from "../store/useJustGitStore";
import type { RepoSnapshot } from "../types/git";
import { dragSeparator, textContentIs } from "./helpers";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getWorktreeStatus: vi.fn(),
  fetchDiff: vi.fn(),
  fetchFileContent: vi.fn(),
  fetchBlame: vi.fn(),
  fetchCommitFiles: vi.fn(),
  applyHunkPatch: vi.fn(),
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

const sampleDiff = "@@ -1,2 +1,2 @@\n" + " const a = 1;\n" + "-const b = 2;\n" + "+const b = 3;\n";

const twoHunkDiff =
  "@@ -1,1 +1,1 @@\n" +
  "-const a = 1;\n" +
  "+const a = 2;\n" +
  "@@ -10,1 +10,1 @@\n" +
  "-const b = 1;\n" +
  "+const b = 2;\n";

/** Gives the hunks and the scroller a layout in jsdom: hunk `i` sits at
 *  `hunkTops[i]` px in the content, inside a `clientHeight`-tall viewport. */
function installHunkLayout(
  hunkTops: number[],
  viewport: { clientHeight: number; scrollHeight: number },
) {
  const HUNK_HEIGHT = 20;
  const isScroller = (el: Element) =>
    (el as HTMLElement).getAttribute("data-testid") === "diff-scroll-container";
  const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const el = this as HTMLElement;
    const scroller = isScroller(el)
      ? el
      : el.closest<HTMLElement>('[data-testid="diff-scroll-container"]');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const hunk = el.getAttribute("data-diff-hunk");
    if (hunk !== null) {
      const index = Number(hunk);
      const top = (hunkTops[index] ?? 0) - scrollTop;
      return {
        top,
        bottom: top + HUNK_HEIGHT,
        height: HUNK_HEIGHT,
      } as DOMRect;
    }
    if (isScroller(el)) {
      return {
        top: 0,
        bottom: viewport.clientHeight,
        height: viewport.clientHeight,
      } as DOMRect;
    }
    return { top: -scrollTop, bottom: 0, height: 0 } as DOMRect;
  });
  const clientSpy = vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (
    this: Element,
  ) {
    return isScroller(this) ? viewport.clientHeight : 0;
  });
  const scrollSpy = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (
    this: Element,
  ) {
    return isScroller(this) ? viewport.scrollHeight : 0;
  });
  return {
    restore() {
      rectSpy.mockRestore();
      clientSpy.mockRestore();
      scrollSpy.mockRestore();
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.fetchDiff).mockResolvedValue(sampleDiff);
  vi.mocked(tauriApi.applyHunkPatch).mockResolvedValue(undefined);
  // Most tests are about the diff; leave attribution pending unless the test
  // explicitly supplies it, so no state update arrives after the test ends.
  vi.mocked(tauriApi.fetchBlame).mockImplementation(() => new Promise(() => {}));
  vi.mocked(tauriApi.fetchDiff).mockResolvedValue(sampleDiff);
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot,
    selectedFile: null,
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "light", locale: "zh-CN" },
      projects: {},
    },
  });
});

/** Fake row layout: hunk headers are 20px tall, every diff row 19px tall. */
function installDiffRowLayout() {
  const ROW = 19;
  const HUNK = 20;
  const zero = {
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  };
  const selector = '[data-testid="diff-line"], [data-testid="diff-split-row"], .diff-line-hunk';
  return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const wrapper = document.querySelector('[data-testid="diff-overview-content"]');
    if (!wrapper) return { ...zero } as DOMRect;
    const rows = Array.from(wrapper.querySelectorAll<HTMLElement>(selector));
    let top = 0;
    for (const el of rows) {
      const height = el.classList.contains("diff-line-hunk") ? HUNK : ROW;
      if (el === this) {
        return {
          ...zero,
          top,
          bottom: top + height,
          height,
          y: top,
        } as DOMRect;
      }
      top += height;
    }
    if (this === wrapper) {
      return { ...zero, height: top, bottom: top } as DOMRect;
    }
    return { ...zero } as DOMRect;
  });
}

describe("DiffViewer", () => {
  it("shows placeholder until a file is selected", () => {
    render(<DiffViewer />);
    expect(screen.getByText("点击左侧文件查看 Diff")).toBeInTheDocument();
  });

  it("shows colored per-line attribution in the main diff as soon as a file is selected", async () => {
    vi.mocked(tauriApi.fetchBlame).mockResolvedValue([
      {
        lineNo: 1,
        commitHash: "1111111111111111111111111111111111111111",
        origLine: 1,
        author: "Alice",
        time: 1_700_000_000,
        summary: "first",
        content: "const a = 1;",
      },
      {
        lineNo: 2,
        commitHash: "2222222222222222222222222222222222222222",
        origLine: 1,
        author: "Bob",
        time: 1_700_100_000,
        summary: "second",
        content: "const b = 3;",
      },
    ]);
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();
    await waitFor(() => expect(tauriApi.fetchBlame).toHaveBeenCalledWith("/repo", "a.ts", null));
    expect(await screen.findByTestId("blame-for-line-1")).toHaveTextContent("Alice");
    expect(screen.getByTestId("blame-for-line-1")).toHaveTextContent("1111111");
    expect(screen.getByTestId("blame-for-line-2")).toHaveTextContent("Bob");
    expect(screen.queryByTestId("blame-for-line-3")).not.toBeInTheDocument();
    expect(screen.getByText("Alice").style.color).not.toBe(screen.getByText("Bob").style.color);
    expect(screen.queryByRole("button", { name: /Blame/i })).not.toBeInTheDocument();
    expect(tauriApi.fetchFileContent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Side by Side" }));
    expect(screen.getAllByTestId("blame-for-line-1")).toHaveLength(1);
    expect(screen.getAllByTestId("blame-for-line-2")).toHaveLength(1);
  });

  it("attributes historical files to the selected commit and worktree files to the active worktree", async () => {
    useJustGitStore.setState({
      activeWorktreePath: "/repo-wt",
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
    });
    const { unmount } = render(<DiffViewer />);
    await waitFor(() =>
      expect(tauriApi.fetchBlame).toHaveBeenCalledWith("/repo", "a.ts", "bbb2222cccc"),
    );
    unmount();

    vi.clearAllMocks();
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(sampleDiff);
    useJustGitStore.setState({
      activeWorktreePath: "/repo-wt",
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    await waitFor(() => expect(tauriApi.fetchBlame).toHaveBeenCalledWith("/repo-wt", "a.ts", null));
  });

  it("keeps the diff usable when blame fails and retries on demand", async () => {
    vi.mocked(tauriApi.fetchBlame)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce([
        {
          lineNo: 2,
          commitHash: "2222222222222222222222222222222222222222",
          origLine: 1,
          author: "Bob",
          time: 1_700_100_000,
          summary: "second",
          content: "const b = 3;",
        },
      ]);
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();
    expect(await screen.findByTestId("blame-error")).toHaveTextContent("无法读取逐行归属");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(tauriApi.fetchBlame).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("blame-for-line-2")).toHaveTextContent("Bob");
    expect(screen.queryByTestId("blame-error")).not.toBeInTheDocument();
  });

  it("shows image files directly in the main view without opening the preview pane", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(
      "Binary files a/assets/photo.png and b/assets/photo.png differ\n",
    );
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      image: { mimeType: "image/png", dataUrl: "data:image/png;base64,AAAA" },
      imageTooLarge: false,
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "assets/photo.png" },
    });
    render(<DiffViewer />);

    const img = await screen.findByTestId("preview-image");
    expect(img).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(img).toHaveAttribute("alt", "photo.png");
    expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
      { source: "wip", path: "assets/photo.png" },
      "/repo",
    );
    expect(screen.queryByRole("button", { name: "预览" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("file-preview-pane")).not.toBeInTheDocument();
    expect(screen.queryByText("二进制文件无法显示文本 Diff。")).not.toBeInTheDocument();
  });

  it("shows an oversized image notice directly in the main view", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(
      "Binary files a/huge.png and b/huge.png differ\n",
    );
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      imageTooLarge: true,
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "huge.png" },
    });
    render(<DiffViewer />);

    expect(await screen.findByText("图片过大，无法预览。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "预览" })).not.toBeInTheDocument();
  });

  it("shows an image from a historical commit in the main view", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(
      "Binary files a/assets/photo.png and b/assets/photo.png differ\n",
    );
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: true,
      content: null,
      image: { mimeType: "image/png", dataUrl: "data:image/png;base64,BBBB" },
      imageTooLarge: false,
    });
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "assets/photo.png" },
    });
    render(<DiffViewer />);

    expect(await screen.findByTestId("preview-image")).toHaveAttribute(
      "src",
      "data:image/png;base64,BBBB",
    );
    expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
      { source: "commit", hash: "bbb2222cccc", path: "assets/photo.png" },
      "/repo",
    );
  });

  it("loads WIP diff, renders inline lines, and switches to side-by-side", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenCalledWith({ source: "wip", path: "a.ts" }, "/repo", {
        staged: false,
        fullContext: false,
      }),
    );
    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();
    expect(screen.getByText(textContentIs("const b = 2;"))).toBeInTheDocument();
    expect(screen.getAllByTestId("diff-line").length).toBeGreaterThanOrEqual(3);

    fireEvent.click(screen.getByRole("button", { name: "Side by Side" }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(textContentIs("const b = 2;"))).toBeInTheDocument();
    expect(screen.getByText(textContentIs("const b = 3;"))).toBeInTheDocument();
  });

  it("loads commit diff via fetchDiff", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
    });
    render(<DiffViewer />);
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenCalledWith(
        { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
        "/repo",
        { staged: false, fullContext: false },
      ),
    );
    expect(await screen.findByText(textContentIs("const a = 1;"))).toBeInTheDocument();
  });

  it("asks before discarding a hunk from the working tree", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    await screen.findByText(textContentIs("const b = 3;"));

    const actions = screen.getByTestId("hunk-actions-0");
    fireEvent.click(within(actions).getByRole("button", { name: "丢弃此块" }));
    const confirm = screen.getByTestId("action-confirm");
    expect(confirm).toHaveTextContent("丢弃这块改动？");
    expect(tauriApi.applyHunkPatch).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "丢弃改动" }));
    await waitFor(() => expect(tauriApi.applyHunkPatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(tauriApi.applyHunkPatch).mock.calls[0][2]).toBe("discard");
  });

  it("switches between diff-only and whole-file context for WIP and commit diffs", async () => {
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);

    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();
    const diffOnly = screen.getByRole("button", { name: "仅 Diff 区域" });
    const whole = screen.getByRole("button", { name: "整个文件" });
    expect(diffOnly).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(whole);
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenLastCalledWith(
        { source: "wip", path: "a.ts" },
        "/repo",
        { staged: false, fullContext: true },
      ),
    );
    expect(whole).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(diffOnly);
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenLastCalledWith(
        { source: "wip", path: "a.ts" },
        "/repo",
        { staged: false, fullContext: false },
      ),
    );

    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
    });
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenLastCalledWith(
        { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
        "/repo",
        { staged: false, fullContext: false },
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "整个文件" }));
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenLastCalledWith(
        { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
        "/repo",
        { staged: false, fullContext: true },
      ),
    );
  });

  it("positions overview markers in the rendered content's pixel space and reports real visible lines", async () => {
    // sampleDiff renders hunk header + context(line 1) + del + add(line 2) = 77px
    const rectSpy = installDiffRowLayout();

    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();

    const overview = await screen.findByTestId("diff-overview");
    const markers = within(overview).getAllByTestId("diff-overview-marker");
    expect(markers).toHaveLength(1);
    expect(markers[0]).toHaveAttribute("data-marker-type", "change");
    // del+add rows span 39..77 out of a 77px content height
    expect(parseFloat(markers[0].style.top)).toBeCloseTo((39 / 77) * 100, 1);
    expect(parseFloat(markers[0].style.height)).toBeCloseTo((38 / 77) * 100, 1);

    const scroller = screen.getByTestId("diff-scroll-container");
    Object.defineProperty(scroller, "scrollHeight", {
      value: 77,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 38,
      configurable: true,
    });
    scroller.scrollTop = 39;
    fireEvent.scroll(scroller);

    const thumb = screen.getByTestId("diff-overview-thumb");
    expect(parseFloat(thumb.style.top)).toBeCloseTo((39 / 77) * 100, 1);
    expect(parseFloat(thumb.style.height)).toBeCloseTo((38 / 77) * 100, 1);
    expect(overview).toHaveAttribute("aria-valuenow", "51");
    // the viewport shows the delete row (no new-file line) and the added line 2
    expect(overview).toHaveAttribute("aria-valuetext", "2\u20132");
    expect(overview.title).toContain("2\u20132");

    rectSpy.mockRestore();
    vi.spyOn(overview, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      bottom: 100,
      right: 18,
      width: 18,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.mouseDown(overview, { clientY: 50 });
    // ratio 0.5 → 0.5 * 77 - 38 / 2 = 19.5, inside the 0..39 scroll range
    expect(scroller.scrollTop).toBeCloseTo(19.5, 1);
  });

  it("keeps overview markers aligned with the rendered rows in side-by-side mode", async () => {
    // hunk header (20) + context row (19) + one change row (19) = 58px
    const rectSpy = installDiffRowLayout();
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Side by Side" }));
    const overview = screen.getByTestId("diff-overview");
    await waitFor(() => {
      const markers = within(overview).getAllByTestId("diff-overview-marker");
      expect(markers).toHaveLength(1);
      expect(markers[0]).toHaveAttribute("data-marker-type", "change");
      expect(parseFloat(markers[0].style.top)).toBeCloseTo((39 / 58) * 100, 1);
      expect(parseFloat(markers[0].style.height)).toBeCloseTo((19 / 58) * 100, 1);
    });
    rectSpy.mockRestore();
  });

  it("opens and closes the file preview pane for commit files", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "# Preview Title\n\nHello **world**\n",
    });
    useJustGitStore.setState({
      selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.md" },
    });
    render(<DiffViewer />);
    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "预览" });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(tauriApi.fetchFileContent).toHaveBeenCalledWith(
        { source: "commit", hash: "bbb2222cccc", path: "a.md" },
        "/repo",
      ),
    );
    expect(screen.getByTestId("file-preview-pane")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Preview Title" })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("关闭预览"));
    expect(screen.queryByTestId("file-preview-pane")).not.toBeInTheDocument();
  });

  it("lets the file preview be dragged and remembers its width", async () => {
    vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
      exists: true,
      binary: false,
      content: "hello",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.md" },
      paneWidths: { ...defaultPaneWidths(), preview: 300 },
    });
    render(<DiffViewer />);
    expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    const preview = await screen.findByTestId("file-preview-pane");
    expect(preview.parentElement).toHaveStyle({ width: "300px" });

    // Dragging left makes a pane on the right wider.
    dragSeparator(screen.getByRole("separator", { name: /拖动调整文件预览宽度/ }), 1000, 880);
    expect(useJustGitStore.getState().paneWidths.preview).toBe(420);
  });

  it("scrolls the file preview with the diff, line for line", async () => {
    // jsdom lays nothing out: give every source line a 10px slot in its scroll
    // box (rectangles are reported in viewport coordinates, as in a browser).
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const scroller = this.parentElement?.closest<HTMLElement>(
        '[data-testid$="-scroll-container"]',
      );
      const line = Number(this.getAttribute("data-source-line") ?? 0);
      return { top: line * 10 - (scroller?.scrollTop ?? 0) } as DOMRect;
    });
    // Nor does it tell when content arrives or reflows: the test reports it.
    const reflows: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          reflows.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const reflow = () =>
      act(() => {
        reflows.forEach((callback) => callback());
      });
    try {
      vi.mocked(tauriApi.fetchFileContent).mockResolvedValue({
        exists: true,
        binary: false,
        content: "# Preview Title\n\nHello **world**\n",
      });
      useJustGitStore.setState({
        selectedFile: { source: "wip", path: "a.md" },
      });
      render(<DiffViewer />);
      expect(await screen.findByText(textContentIs("const b = 3;"))).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "预览" }));
      await screen.findByRole("heading", { name: "Preview Title" });
      reflow();
      const diff = screen.getByTestId("diff-scroll-container");
      const preview = screen.getByTestId("preview-scroll-container");
      // The diff sits above its first line, where the preview's title starts.
      expect(preview.scrollTop).toBe(10);

      diff.scrollTop = 20;
      fireEvent.scroll(diff);
      // The diff's line 2 is the middle of the preview's "Hello" paragraph.
      expect(preview.scrollTop).toBe(20);

      preview.scrollTop = 30;
      fireEvent.scroll(preview);
      expect(diff.scrollTop).toBe(20);
      // The preview keeps where the user scrolled it; the diff lines up with it.
      expect(preview.scrollTop).toBe(30);

      // The browser reporting the diff's move does not move the preview again.
      fireEvent.scroll(diff);
      expect(preview.scrollTop).toBe(20);
    } finally {
      rects.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("handles binary and empty diffs", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue("Binary files a/x.png and b/x.png differ\n");
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    const { unmount } = render(<DiffViewer />);
    expect(await screen.findByText("二进制文件无法显示文本 Diff。")).toBeInTheDocument();
    unmount();

    vi.mocked(tauriApi.fetchDiff).mockResolvedValue("");
    render(<DiffViewer />);
    expect(await screen.findByText("此文件没有文本差异。")).toBeInTheDocument();
  });

  it("starts in split view with whole-file context when settings say so", async () => {
    useJustGitStore.setState({
      settings: {
        ...useJustGitStore.getState().settings,
        global: {
          ...useJustGitStore.getState().settings.global,
          diffViewMode: "split",
          diffScope: "full",
        },
      },
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    await waitFor(() =>
      expect(tauriApi.fetchDiff).toHaveBeenCalledWith({ source: "wip", path: "a.ts" }, "/repo", {
        staged: false,
        fullContext: true,
      }),
    );
    expect(screen.getByRole("button", { name: "Side by Side" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("renders backend error messages", async () => {
    vi.mocked(tauriApi.fetchDiff).mockRejectedValue({
      code: "git_command_failed",
      params: { code: "128" },
      detail: "boom",
    });
    useJustGitStore.setState({
      selectedFile: { source: "wip", path: "a.ts" },
    });
    render(<DiffViewer />);
    expect(await screen.findByText(/Git 命令执行失败 \(128\): boom/)).toBeInTheDocument();
  });
  it("puts the first change of a freshly opened commit-file diff in view", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(twoHunkDiff);
    // Hunk 0 sits 400px down the content, in a 200px-tall viewport over 2000px
    // of scrolled content: centring it means scrollTop 310.
    const layout = installHunkLayout([400, 900], {
      clientHeight: 200,
      scrollHeight: 2000,
    });
    try {
      useJustGitStore.setState({
        selectedFile: { source: "commit", hash: "bbb2222cccc", path: "a.ts" },
      });
      render(<DiffViewer />);
      expect(await screen.findByText(textContentIs("const a = 2;"))).toBeInTheDocument();
      const scroller = screen.getByTestId("diff-scroll-container");
      await waitFor(() => expect(scroller.scrollTop).toBe(310));
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("1/2");
    } finally {
      layout.restore();
    }
  });

  it("jumps between changes with the previous/next buttons and follows the scroll", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(twoHunkDiff);
    const layout = installHunkLayout([400, 900], {
      clientHeight: 200,
      scrollHeight: 2000,
    });
    try {
      useJustGitStore.setState({
        selectedFile: { source: "wip", path: "a.ts" },
      });
      render(<DiffViewer />);
      expect(await screen.findByText(textContentIs("const a = 2;"))).toBeInTheDocument();
      const scroller = screen.getByTestId("diff-scroll-container");
      await waitFor(() => expect(scroller.scrollTop).toBe(310));

      const prev = screen.getByRole("button", { name: "上一个改动" });
      const next = screen.getByRole("button", { name: "下一个改动" });
      expect(prev).toBeDisabled();
      expect(next).toBeEnabled();
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("1/2");

      fireEvent.click(next);
      expect(scroller.scrollTop).toBe(810);
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("2/2");
      expect(next).toBeDisabled();
      expect(prev).toBeEnabled();

      fireEvent.click(prev);
      expect(scroller.scrollTop).toBe(310);
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("1/2");

      // Scrolling by hand brings the change at the middle of the viewport
      // into the counter and the buttons.
      scroller.scrollTop = 810;
      fireEvent.scroll(scroller);
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("2/2");
      expect(next).toBeDisabled();

      // Opening another file starts again from its first change.
      useJustGitStore.setState({
        selectedFile: { source: "commit", hash: "ccc3333", path: "b.ts" },
      });
      await waitFor(() =>
        expect(tauriApi.fetchDiff).toHaveBeenLastCalledWith(
          { source: "commit", hash: "ccc3333", path: "b.ts" },
          "/repo",
          { staged: false, fullContext: false },
        ),
      );
      await waitFor(() => expect(scroller.scrollTop).toBe(310));
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("1/2");
    } finally {
      layout.restore();
    }
  });
  it("opens at the first change when switching files in the Changes list", async () => {
    vi.mocked(tauriApi.fetchDiff).mockResolvedValue(twoHunkDiff);
    const layout = installHunkLayout([400, 900], {
      clientHeight: 200,
      scrollHeight: 2000,
    });
    try {
      // Clicking a changed file in the Changes list selects it as a wip file.
      useJustGitStore.setState({
        selectedFile: { source: "wip", path: "a.ts" },
      });
      render(<DiffViewer />);
      expect(await screen.findByText(textContentIs("const a = 2;"))).toBeInTheDocument();
      const scroller = screen.getByTestId("diff-scroll-container");
      await waitFor(() => expect(scroller.scrollTop).toBe(310));

      // The reader is on the second change when they click the next file.
      fireEvent.click(screen.getByRole("button", { name: "下一个改动" }));
      expect(scroller.scrollTop).toBe(810);

      vi.mocked(tauriApi.fetchDiff).mockResolvedValue(
        "@@ -20,1 +20,3 @@\n" + "+const c = 1;\n" + "+const c = 2;\n" + "+const c = 3;\n",
      );
      useJustGitStore.setState({
        selectedFile: { source: "wip", path: "b.ts" },
      });
      expect(await screen.findByText(textContentIs("const c = 1;"))).toBeInTheDocument();
      await waitFor(() => expect(scroller.scrollTop).toBe(310));
      expect(screen.getByTestId("hunk-position")).toHaveTextContent("1/1");
      expect(screen.getByRole("button", { name: "下一个改动" })).toBeDisabled();
    } finally {
      layout.restore();
    }
  });
});
