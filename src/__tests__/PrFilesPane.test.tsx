import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { PrFilesPane } from "../components/pr/PrFilesPane";
import { usePrStore } from "../store/usePrStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import { dragSeparator, prDetail, textContentIs } from "./helpers";

vi.mock("../api/provider", () => ({
  repoInfo: vi.fn(),
  prList: vi.fn(),
  prForBranch: vi.fn(),
  prView: vi.fn(),
  prDiff: vi.fn(),
  prPrefill: vi.fn(),
  prCreate: vi.fn(),
  prComment: vi.fn(),
  prResolveThread: vi.fn(),
  prReview: vi.fn(),
  prMerge: vi.fn(),
  prClose: vi.fn(),
  prReopen: vi.fn(),
  prReady: vi.fn(),
  providerCredentials: vi.fn().mockResolvedValue([]),
  providerSaveToken: vi.fn(),
  providerClearToken: vi.fn(),
  providerTestToken: vi.fn(),
}));

vi.mock("../api/github", () => ({
  ghStatus: vi.fn(),
  ghAuthStatus: vi.fn(),
  ghAuthLogin: vi.fn(),
  ghAuthCancel: vi.fn(),
  ghAuthLogout: vi.fn(),
  ghAuthSwitch: vi.fn(),
  onGhAuthCode: vi.fn(),
  openExternal: vi.fn(),
  ghRepoInfo: vi.fn(),
  ghPrList: vi.fn(),
  ghPrForBranch: vi.fn(),
  ghPrView: vi.fn(),
  ghPrDiff: vi.fn(),
  ghPrPrefill: vi.fn(),
  ghPrCreate: vi.fn(),
  ghPrComment: vi.fn(),
  ghPrResolveThread: vi.fn(),
  ghPrReview: vi.fn(),
  ghPrMerge: vi.fn(),
  ghPrClose: vi.fn(),
  ghPrReopen: vi.fn(),
  ghPrReady: vi.fn(),
}));

const PATCH_WITH_TWO_FILES =
  "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-const b = 2;\n+const b = 3;\ndiff --git a/b.ts b/b.ts\n@@ -0,0 +1 @@\n+export const b = 1;\n";

beforeEach(() => {
  vi.clearAllMocks();
  usePrStore.getState().reset();
  useJustGitStore.setState({ settings: DEFAULT_SETTINGS });
});

describe("PrFilesPane", () => {
  it("shows the selected file's diff lines and switches files", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [
          { path: "a.ts", additions: 1, deletions: 1 },
          { path: "b.ts", additions: 1, deletions: 0 },
        ],
      }),
      diffText: PATCH_WITH_TWO_FILES,
    });
    render(<PrFilesPane worktreePath="/repo" />);
    expect(screen.getByText(textContentIs("const b = 3;"))).toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId("pr-file-item")[1]);
    expect(screen.getByText(textContentIs("export const b = 1;"))).toBeInTheDocument();
  });

  it("lets the file list be dragged and remembers its width", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
      }),
      diffText: PATCH_WITH_TWO_FILES,
    });
    render(<PrFilesPane worktreePath="/repo" />);

    dragSeparator(
      screen.getByRole("separator", { name: /拖动调整 PR 文件列表宽度/ }),
      220,
      320
    );
    expect(useJustGitStore.getState().paneWidths.prFiles).toBe(320);
  });

  it("explains when a file has no diff text in the patch", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "image.png", additions: 0, deletions: 0 }],
      }),
      diffText: "",
    });
    render(<PrFilesPane worktreePath="/repo" />);
    expect(screen.getByText(/没有可显示的 diff/)).toBeInTheDocument();
  });
});

describe("PrFilesPane inline comment trigger", () => {
  it("keeps the add-comment trigger inside the diff row and opens the composer", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
      }),
      diffText:
        "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-const b = 2;\n+const b = 3;\n",
    });
    render(<PrFilesPane worktreePath="/repo" />);

    const triggers = screen.getAllByTestId("pr-add-comment");
    expect(triggers.length).toBe(2);
    for (const trigger of triggers) {
      expect(trigger.closest('[data-testid="diff-line"]')).not.toBeNull();
    }

    fireEvent.click(triggers[1]);
    expect(screen.getByTestId("pr-inline-comment")).toBeInTheDocument();
    // The open composer replaces its own trigger instead of adding another row.
    expect(screen.getAllByTestId("pr-add-comment").length).toBe(1);
  });
});

describe("PrFilesPane minimap", () => {
  it("renders the diff overview bar beside the PR file diff", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "a.ts", additions: 1, deletions: 0 }],
      }),
      diffText: "diff --git a/a.ts b/a.ts\n@@ -0,0 +1 @@\n+const a = 1;\n",
    });
    render(<PrFilesPane worktreePath="/repo" />);
    expect(screen.getByTestId("diff-overview")).toBeInTheDocument();
  });
});

describe("PrFilesPane selection", () => {
  it("falls back to the first file when the selected path is not in the current PR", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [
          { path: "a.ts", additions: 1, deletions: 0 },
          { path: "b.ts", additions: 1, deletions: 0 },
        ],
      }),
      diffText:
        "diff --git a/a.ts b/a.ts\n@@ -0,0 +1 @@\n+const fromA = 1;\ndiff --git a/b.ts b/b.ts\n@@ -0,0 +1 @@\n+const fromB = 1;\n",
    });
    render(<PrFilesPane worktreePath="/repo" />);
    const items = screen.getAllByTestId("pr-file-item");
    fireEvent.click(items[1]);
    expect(screen.getByText(textContentIs("const fromB = 1;"))).toBeInTheDocument();

    act(() => {
      usePrStore.setState({
        activePrTab: 13,
        detail: prDetail({
          number: 13,
          files: [{ path: "c.ts", additions: 1, deletions: 0 }],
        }),
        diffText: "diff --git a/c.ts b/c.ts\n@@ -0,0 +1 @@\n+const fromC = 1;\n",
      });
    });
    expect(screen.getByText(textContentIs("const fromC = 1;"))).toBeInTheDocument();
  });
});
