import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrView } from "../components/github/PrView";
import { PrFilesPane } from "../components/github/PrFilesPane";
import { useGithubStore } from "../store/useGithubStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as ghApi from "../api/github";
import { prDetail } from "./helpers";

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
  useGithubStore.getState().reset();
  useJustGitStore.setState({ settings: DEFAULT_SETTINGS });
  vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(ghApi.ghPrDiff).mockResolvedValue(PATCH);
});

describe("PR review", () => {
  it("submits an approval from the header review modal", async () => {
    vi.mocked(ghApi.ghPrReview).mockResolvedValue(undefined);
    useGithubStore.setState({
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
      expect(ghApi.ghPrReview).toHaveBeenCalledWith(
        "/repo",
        12,
        "approve",
        "looks good"
      )
    );
    await waitFor(() => expect(ghApi.ghPrView).toHaveBeenCalled());
  });

  it("shows the error inline and keeps the modal open when review submission fails", async () => {
    vi.mocked(ghApi.ghPrReview).mockRejectedValue({
      code: "gh_command_failed",
      detail: "403 forbidden",
    });
    useGithubStore.setState({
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
    vi.mocked(ghApi.ghPrComment).mockResolvedValue(undefined);
    useGithubStore.setState({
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
      expect(ghApi.ghPrComment).toHaveBeenCalledWith("/repo", 12, {
        body: "nit",
        commitId: "sha",
        path: "a.ts",
        line: 1,
        side: "RIGHT",
      })
    );
    await waitFor(() => expect(ghApi.ghPrView).toHaveBeenCalled());
  });

  it("renders existing threads under their line and resolves them", async () => {
    vi.mocked(ghApi.ghPrResolveThread).mockResolvedValue(undefined);
    useGithubStore.setState({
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
      expect(ghApi.ghPrResolveThread).toHaveBeenCalledWith("/repo", "T1", true)
    );
  });

  it("replies in an existing thread", async () => {
    vi.mocked(ghApi.ghPrComment).mockResolvedValue(undefined);
    useGithubStore.setState({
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
      expect(ghApi.ghPrComment).toHaveBeenCalledWith("/repo", 12, {
        body: "fixed",
        replyToCommentId: 99,
      })
    );
  });

  it("shows the error inline and keeps the comment text when posting fails", async () => {
    vi.mocked(ghApi.ghPrComment).mockRejectedValue({
      code: "gh_command_failed",
      detail: "422 Unprocessable",
    });
    useGithubStore.setState({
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
    vi.mocked(ghApi.openExternal).mockResolvedValue(undefined);
    useGithubStore.setState({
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
      expect(ghApi.openExternal).toHaveBeenCalledWith(
        "https://github.com/o/r/actions/runs/1"
      )
    );
  });
});
