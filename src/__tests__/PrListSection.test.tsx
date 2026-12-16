import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrListSection } from "../components/pr/PrListSection";
import { usePrStore } from "../store/usePrStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as prApi from "../api/provider";
import { prSummary } from "./helpers";
import type { RepoSnapshot } from "../types/git";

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

const snapshot: RepoSnapshot = {
  repoPath: "/repo",
  commonDir: "/repo/.git",
  worktrees: [],
  branches: [],
  commits: [],
  activeStatus: {
    branch: "feat/login",
    headOid: "aaa1111",
    ahead: 0,
    behind: 0,
    files: [],
    hasConflicts: false,
    operationInProgress: "none",
  },
  recovery: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  usePrStore.getState().reset();
  useJustGitStore.setState({
    snapshot,
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    settings: DEFAULT_SETTINGS,
  });
  vi.mocked(prApi.repoInfo).mockResolvedValue({
    provider: "github",
    host: "github.com",
    owner: "o",
    name: "r",
    path: "o/r",
    capabilities: {
      reviews: true,
      inlineComments: true,
      checks: true,
      draft: true,
      readyForReview: true,
      deleteBranch: true,
      mergeMethods: ["merge", "squash", "rebase"],
    },
  });
  vi.mocked(prApi.prList).mockResolvedValue([]);
  vi.mocked(prApi.prForBranch).mockResolvedValue(null);
});

describe("PrListSection", () => {
  it("lists PRs with checks summary and opens one on click", async () => {
    vi.mocked(prApi.prList).mockResolvedValue([
      prSummary({
        number: 12,
        checksSummary: { passing: 1, failing: 1, pending: 0, total: 2 },
      }),
    ]);
    vi.mocked(prApi.prView).mockResolvedValue(
      // openPr reloads the detail via the store
      (await import("./helpers")).prDetail({ number: 12 })
    );
    vi.mocked(prApi.prDiff).mockResolvedValue("");
    render(<PrListSection worktreePath="/repo" />);
    expect(await screen.findByText(/#12/)).toBeInTheDocument();
    expect(screen.getByTestId("pr-list-item")).toHaveAttribute(
      "data-checks",
      "fail"
    );
    fireEvent.click(screen.getByTestId("pr-list-item"));
    await waitFor(() =>
      expect(usePrStore.getState().activePrTab).toBe(12)
    );
  });

  it("switches the state filter and reloads through the store", async () => {
    render(<PrListSection worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "已关闭" }));
    await waitFor(() =>
      expect(prApi.prList).toHaveBeenLastCalledWith("/repo", "closed")
    );
  });

  it("explains a non-GitHub repository instead of crashing", async () => {
    vi.mocked(prApi.repoInfo).mockRejectedValue({
      code: "gh_not_github_repo",
    });
    render(<PrListSection worktreePath="/repo" />);
    expect(
      await screen.findByText(/不是 GitHub 仓库/)
    ).toBeInTheDocument();
  });

  it("shows the create button when the current branch has no PR", async () => {
    const onCreatePr = vi.fn();
    render(<PrListSection worktreePath="/repo" onCreatePr={onCreatePr} />);
    const button = await screen.findByTestId("pr-create-button");
    fireEvent.click(button);
    expect(onCreatePr).toHaveBeenCalled();
  });

  it("shows the current branch PR badge and opens it", async () => {
    vi.mocked(prApi.prForBranch).mockResolvedValue(prSummary({ number: 12 }));
    vi.mocked(prApi.prView).mockResolvedValue(
      (await import("./helpers")).prDetail({ number: 12 })
    );
    vi.mocked(prApi.prDiff).mockResolvedValue("");
    render(<PrListSection worktreePath="/repo" />);
    const row = await screen.findByTestId("pr-current-branch");
    await waitFor(() => expect(row).toHaveTextContent("#12"));
    expect(screen.queryByTestId("pr-create-button")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /#12/ }));
    await waitFor(() => expect(usePrStore.getState().activePrTab).toBe(12));
  });

  it("bounds the PR list so a long list scrolls inside its section", async () => {
    vi.mocked(prApi.prList).mockResolvedValue([
      prSummary({ number: 1 }),
      prSummary({ number: 2 }),
      prSummary({ number: 3 }),
      prSummary({ number: 4 }),
      prSummary({ number: 5 }),
    ]);
    render(<PrListSection worktreePath="/repo" />);
    const list = await screen.findByTestId("pr-list");
    expect(list).toHaveClass("min-h-[56px]");
    expect(list).toHaveClass("max-h-[208px]");
    expect(list).toHaveClass("overflow-y-auto");
    expect(screen.getAllByTestId("pr-list-item")).toHaveLength(5);
  });

  it("leaves no list box behind when there are no PRs", async () => {
    render(<PrListSection worktreePath="/repo" />);
    expect(
      await screen.findByText("这个状态过滤下没有 PR。")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("pr-list")).not.toBeInTheDocument();
  });
});
