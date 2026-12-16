import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrCreateModal } from "../components/pr/PrCreateModal";
import { PrListSection } from "../components/pr/PrListSection";
import { usePrStore } from "../store/usePrStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as prApi from "../api/provider";
import { prDetail, prPrefill, prSummary } from "./helpers";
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
  vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(prApi.prDiff).mockResolvedValue("");
});

describe("PrCreateModal", () => {
  it("prefills from local commits and disables submit until the branch is pushed", async () => {
    vi.mocked(prApi.prPrefill).mockResolvedValue(
      prPrefill({ headPushed: false })
    );
    render(
      <PrCreateModal worktreePath="/repo" branch="feat/login" onClose={() => {}} />
    );
    expect(
      await screen.findByDisplayValue("feat: add login")
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("- feat: add login")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "创建 PR" })).toBeDisabled();
    expect(screen.getByText(/先 push/)).toBeInTheDocument();
  });

  it("creates the PR, opens its tab and closes the modal", async () => {
    vi.mocked(prApi.prPrefill).mockResolvedValue(prPrefill());
    vi.mocked(prApi.prCreate).mockResolvedValue(prSummary({ number: 12 }));
    const onClose = vi.fn();
    render(
      <PrCreateModal worktreePath="/repo" branch="feat/login" onClose={onClose} />
    );
    fireEvent.click(await screen.findByRole("button", { name: "创建 PR" }));
    await waitFor(() =>
      expect(prApi.prCreate).toHaveBeenCalledWith("/repo", {
        base: "main",
        head: "feat/login",
        title: "feat: add login",
        body: "- feat: add login",
        draft: false,
      })
    );
    await waitFor(() =>
      expect(usePrStore.getState().activePrTab).toBe(12)
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the form and shows the error when creation fails", async () => {
    vi.mocked(prApi.prPrefill).mockResolvedValue(prPrefill());
    vi.mocked(prApi.prCreate).mockRejectedValue({
      code: "gh_command_failed",
      detail: "Head ref must be a branch",
    });
    render(
      <PrCreateModal worktreePath="/repo" branch="feat/login" onClose={() => {}} />
    );
    fireEvent.click(await screen.findByRole("button", { name: "创建 PR" }));
    expect(await screen.findByTestId("pr-create-error")).toHaveTextContent(
      "Head ref must be a branch"
    );
    expect(screen.getByDisplayValue("feat: add login")).toBeInTheDocument();
  });

  it("opens the modal from the PR list create button", async () => {
    vi.mocked(prApi.prPrefill).mockResolvedValue(prPrefill());
    render(<PrListSection worktreePath="/repo" />);
    fireEvent.click(await screen.findByTestId("pr-create-button"));
    expect(await screen.findByTestId("pr-create-modal")).toBeInTheDocument();
    expect(prApi.prPrefill).toHaveBeenCalledWith("/repo", "feat/login");
  });
});

describe("PrCreateModal prefill failures", () => {
  it("blocks submit after a failed prefill and retries", async () => {
    vi.mocked(prApi.prPrefill).mockRejectedValueOnce({
      code: "gh_command_failed",
      detail: "prefill boom",
    });
    render(
      <PrCreateModal worktreePath="/repo" branch="feat/login" onClose={() => {}} />
    );
    expect(await screen.findByTestId("pr-create-error")).toHaveTextContent(
      "prefill boom"
    );
    expect(screen.getByRole("button", { name: "创建 PR" })).toBeDisabled();
    vi.mocked(prApi.prPrefill).mockResolvedValueOnce(prPrefill());
    fireEvent.click(screen.getByTestId("pr-prefill-retry"));
    await waitFor(() =>
      expect(screen.getByDisplayValue("feat: add login")).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: "创建 PR" })).toBeEnabled();
  });
});
