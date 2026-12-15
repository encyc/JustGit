import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrCreateModal } from "../components/github/PrCreateModal";
import { PrListSection } from "../components/github/PrListSection";
import { useGithubStore } from "../store/useGithubStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as ghApi from "../api/github";
import { prDetail, prPrefill, prSummary } from "./helpers";
import type { RepoSnapshot } from "../types/git";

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
  useGithubStore.getState().reset();
  useJustGitStore.setState({
    snapshot,
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    settings: DEFAULT_SETTINGS,
  });
  vi.mocked(ghApi.ghRepoInfo).mockResolvedValue({
    host: "github.com",
    owner: "o",
    name: "r",
  });
  vi.mocked(ghApi.ghPrList).mockResolvedValue([]);
  vi.mocked(ghApi.ghPrForBranch).mockResolvedValue(null);
  vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(ghApi.ghPrDiff).mockResolvedValue("");
});

describe("PrCreateModal", () => {
  it("prefills from local commits and disables submit until the branch is pushed", async () => {
    vi.mocked(ghApi.ghPrPrefill).mockResolvedValue(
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
    vi.mocked(ghApi.ghPrPrefill).mockResolvedValue(prPrefill());
    vi.mocked(ghApi.ghPrCreate).mockResolvedValue(prSummary({ number: 12 }));
    const onClose = vi.fn();
    render(
      <PrCreateModal worktreePath="/repo" branch="feat/login" onClose={onClose} />
    );
    fireEvent.click(await screen.findByRole("button", { name: "创建 PR" }));
    await waitFor(() =>
      expect(ghApi.ghPrCreate).toHaveBeenCalledWith("/repo", {
        base: "main",
        head: "feat/login",
        title: "feat: add login",
        body: "- feat: add login",
        draft: false,
      })
    );
    await waitFor(() =>
      expect(useGithubStore.getState().activePrTab).toBe(12)
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the form and shows the error when creation fails", async () => {
    vi.mocked(ghApi.ghPrPrefill).mockResolvedValue(prPrefill());
    vi.mocked(ghApi.ghPrCreate).mockRejectedValue({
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
    vi.mocked(ghApi.ghPrPrefill).mockResolvedValue(prPrefill());
    render(<PrListSection worktreePath="/repo" />);
    fireEvent.click(await screen.findByTestId("pr-create-button"));
    expect(await screen.findByTestId("pr-create-modal")).toBeInTheDocument();
    expect(ghApi.ghPrPrefill).toHaveBeenCalledWith("/repo", "feat/login");
  });
});

describe("PrCreateModal prefill failures", () => {
  it("blocks submit after a failed prefill and retries", async () => {
    vi.mocked(ghApi.ghPrPrefill).mockRejectedValueOnce({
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
    vi.mocked(ghApi.ghPrPrefill).mockResolvedValueOnce(prPrefill());
    fireEvent.click(screen.getByTestId("pr-prefill-retry"));
    await waitFor(() =>
      expect(screen.getByDisplayValue("feat: add login")).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: "创建 PR" })).toBeEnabled();
  });
});
