import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrMergeBox } from "../components/pr/PrMergeBox";
import { usePrStore } from "../store/usePrStore";
import * as prApi from "../api/provider";
import { prDetail } from "./helpers";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  queryCliLogs: vi.fn().mockResolvedValue([]),
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
  usePrStore.getState().reset();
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
  vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(prApi.prDiff).mockResolvedValue("");
});

describe("PrMergeBox", () => {
  it("merges with squash after confirmation and never sends delete-branch to gh", async () => {
    vi.mocked(prApi.prMerge).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        headRefName: "feat/login",
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
      }),
    });
    vi.mocked(prApi.prView).mockResolvedValue(
      prDetail({
        number: 12,
        headRefName: "feat/login",
        state: "MERGED",
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
      })
    );
    render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "合并 PR" }));
    expect(screen.getByTestId("pr-merge-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认合并" }));
    await waitFor(() =>
      expect(prApi.prMerge).toHaveBeenCalledWith(
        "/repo",
        12,
        "squash",
        false,
        "feat/login"
      )
    );
    await waitFor(() => expect(prApi.prView).toHaveBeenCalled());
    await waitFor(() => expect(tauriApi.queryCliLogs).toHaveBeenCalled());
    await waitFor(() =>
      expect(usePrStore.getState().detail?.state).toBe("MERGED")
    );
  });

  it("disables merging and explains why when the PR is not mergeable", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        mergeable: "CONFLICTING",
        mergeStateStatus: "DIRTY",
      }),
    });
    render(<PrMergeBox worktreePath="/repo" />);
    expect(screen.getByRole("button", { name: "合并 PR" })).toBeDisabled();
    expect(screen.getByText(/DIRTY/)).toBeInTheDocument();
  });

  it("shows the error and keeps the PR open when merging fails", async () => {
    vi.mocked(prApi.prMerge).mockRejectedValue({
      code: "gh_command_failed",
      detail: "branch protection",
    });
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
      }),
    });
    render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "合并 PR" }));
    fireEvent.click(screen.getByRole("button", { name: "确认合并" }));
    expect(await screen.findByTestId("pr-merge-error")).toHaveTextContent(
      "branch protection"
    );
    expect(usePrStore.getState().detail?.state).toBe("OPEN");
  });

  it("closes the PR after confirmation", async () => {
    vi.mocked(prApi.prClose).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, headRefName: "feat/login" }),
    });
    render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "关闭 PR" }));
    fireEvent.click(screen.getByRole("button", { name: "确认关闭" }));
    await waitFor(() =>
      expect(prApi.prClose).toHaveBeenCalledWith(
        "/repo",
        12,
        false,
        "feat/login"
      )
    );
  });

  it("reopens a closed PR and marks a draft ready", async () => {
    vi.mocked(prApi.prReopen).mockResolvedValue(undefined);
    vi.mocked(prApi.prReady).mockResolvedValue(undefined);
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, state: "CLOSED" }),
    });
    const { rerender } = render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "重新打开" }));
    await waitFor(() =>
      expect(prApi.prReopen).toHaveBeenCalledWith("/repo", 12)
    );

    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, isDraft: true }),
    });
    rerender(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "标记为可审阅" }));
    await waitFor(() =>
      expect(prApi.prReady).toHaveBeenCalledWith("/repo", 12)
    );
  });
});

describe("PrMergeBox fork pull requests", () => {
  it("hides the delete-branch checkbox for fork PRs", () => {
    usePrStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        headRefName: "feat/login",
        isCrossRepository: true,
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
      }),
    });
    render(<PrMergeBox worktreePath="/repo" />);
    expect(
      screen.queryByText(/删除远端分支|Delete the remote branch/)
    ).not.toBeInTheDocument();
  });
});
