import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrView } from "../components/pr/PrView";
import { PrFilesPane } from "../components/pr/PrFilesPane";
import { usePrStore } from "../store/usePrStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import * as prApi from "../api/provider";
import { prDetail } from "./helpers";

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

vi.mock("../api/tauri", () => ({ openExternal: vi.fn() }));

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

const PATCH =
  "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-const b = 2;\n+const b = 3;\n";

const thread = {
  id: "T1",
  path: "a.ts",
  line: 1,
  side: "RIGHT" as const,
  isResolved: false,
  isOutdated: false,
  comments: [
    {
      id: "c1",
      databaseId: 99,
      author: "alice",
      body: "nit",
      createdAt: "2026-12-15T10:00:00Z",
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  usePrStore.getState().reset();
  useJustGitStore.setState({ settings: DEFAULT_SETTINGS });
  vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(prApi.prDiff).mockResolvedValue(PATCH);
});

describe("PR review", () => {
  it("submits an approval from the header review modal", async () => {
    vi.mocked(prApi.prReview).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({ number: 12 }),
    });
    render(<PrView worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "批准" }));
    expect(screen.getByTestId("pr-review-modal")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "looks good" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交审阅" }));
    await waitFor(() =>
      expect(prApi.prReview).toHaveBeenCalledWith(
        "/repo",
        12,
        "approve",
        "looks good"
      )
    );
    await waitFor(() => expect(prApi.prView).toHaveBeenCalled());
  });

  it("shows the error inline and keeps the modal open when review submission fails", async () => {
    vi.mocked(prApi.prReview).mockRejectedValue({
      code: "gh_command_failed",
      detail: "403 forbidden",
    });
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({ number: 12 }),
    });
    render(<PrView worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "请求修改" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "please fix" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交审阅" }));
    expect(await screen.findByTestId("pr-review-error")).toHaveTextContent(
      "403 forbidden"
    );
    expect(screen.getByTestId("pr-review-modal")).toBeInTheDocument();
  });

  it("posts an inline comment on the right line and refreshes", async () => {
    vi.mocked(prApi.prComment).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        headRefOid: "sha",
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
        threads: [],
      }),
      diffText: PATCH,
    });
    render(<PrFilesPane worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "评论新文件第 1 行" }));
    const box = screen.getByRole("textbox", { name: "行内评论" });
    fireEvent.change(box, { target: { value: "nit" } });
    fireEvent.click(screen.getByRole("button", { name: "发表评论" }));
    await waitFor(() =>
      expect(prApi.prComment).toHaveBeenCalledWith("/repo", 12, {
        body: "nit",
        commitId: "sha",
        path: "a.ts",
        line: 1,
        side: "RIGHT",
      })
    );
    await waitFor(() => expect(prApi.prView).toHaveBeenCalled());
  });

  it("renders existing threads under their line and resolves them", async () => {
    vi.mocked(prApi.prResolveThread).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
        threads: [thread],
      }),
      diffText: PATCH,
    });
    render(<PrFilesPane worktreePath="/repo" />);
    expect(screen.getByText("nit")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "标记已解决" }));
    await waitFor(() =>
      expect(prApi.prResolveThread).toHaveBeenCalledWith("/repo", "T1", true)
    );
  });

  it("replies in an existing thread", async () => {
    vi.mocked(prApi.prComment).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
        threads: [thread],
      }),
      diffText: PATCH,
    });
    render(<PrFilesPane worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "回复" }));
    fireEvent.change(screen.getByRole("textbox", { name: "回复此线程" }), {
      target: { value: "fixed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发表评论" }));
    await waitFor(() =>
      expect(prApi.prComment).toHaveBeenCalledWith("/repo", 12, {
        body: "fixed",
        replyToCommentId: 99,
      })
    );
  });

  it("shows the error inline and keeps the comment text when posting fails", async () => {
    vi.mocked(prApi.prComment).mockRejectedValue({
      code: "gh_command_failed",
      detail: "422 Unprocessable",
    });
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        headRefOid: "sha",
        files: [{ path: "a.ts", additions: 1, deletions: 1 }],
        threads: [],
      }),
      diffText: PATCH,
    });
    render(<PrFilesPane worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "评论新文件第 1 行" }));
    const box = screen.getByRole("textbox", { name: "行内评论" });
    fireEvent.change(box, { target: { value: "nit" } });
    fireEvent.click(screen.getByRole("button", { name: "发表评论" }));
    expect(await screen.findByTestId("pr-comment-error")).toHaveTextContent(
      "422 Unprocessable"
    );
    expect(box).toHaveValue("nit");
  });
});

describe("PR checks list", () => {
  it("lists checks with state and opens their link", async () => {
    vi.mocked(tauriApi.openExternal).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({
        number: 12,
        checks: [
          {
            name: "ci / build",
            state: "SUCCESS",
            bucket: "pass",
            link: "https://github.com/o/r/actions/runs/1",
            description: null,
            workflow: "ci",
            startedAt: null,
            completedAt: null,
          },
        ],
      }),
    });
    render(<PrView worktreePath="/repo" />);
    expect(screen.getByTestId("pr-checks")).toHaveTextContent("ci / build");
    expect(screen.getByTestId("pr-checks")).toHaveTextContent("success");
    fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
    await waitFor(() =>
      expect(tauriApi.openExternal).toHaveBeenCalledWith(
        "https://github.com/o/r/actions/runs/1"
      )
    );
  });
});
