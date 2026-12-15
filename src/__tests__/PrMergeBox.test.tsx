import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrMergeBox } from "../components/github/PrMergeBox";
import { useGithubStore } from "../store/useGithubStore";
import * as ghApi from "../api/github";
import { prDetail } from "./helpers";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  queryCliLogs: vi.fn().mockResolvedValue([]),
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
  useGithubStore.getState().reset();
  vi.mocked(ghApi.ghRepoInfo).mockResolvedValue({
    host: "github.com",
    owner: "o",
    name: "r",
  });
  vi.mocked(ghApi.ghPrList).mockResolvedValue([]);
  vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(ghApi.ghPrDiff).mockResolvedValue("");
});

describe("PrMergeBox", () => {
  it("merges with squash after confirmation and never sends delete-branch to gh", async () => {
    vi.mocked(ghApi.ghPrMerge).mockResolvedValue(undefined);
    useGithubStore.setState({
      activePrTab: 12,
      detail: prDetail({
        number: 12,
        headRefName: "feat/login",
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
      }),
    });
    vi.mocked(ghApi.ghPrView).mockResolvedValue(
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
      expect(ghApi.ghPrMerge).toHaveBeenCalledWith(
        "/repo",
        12,
        "squash",
        false,
        "feat/login"
      )
    );
    await waitFor(() => expect(ghApi.ghPrView).toHaveBeenCalled());
    await waitFor(() => expect(tauriApi.queryCliLogs).toHaveBeenCalled());
    await waitFor(() =>
      expect(useGithubStore.getState().detail?.state).toBe("MERGED")
    );
  });

  it("disables merging and explains why when the PR is not mergeable", () => {
    useGithubStore.setState({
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
    vi.mocked(ghApi.ghPrMerge).mockRejectedValue({
      code: "gh_command_failed",
      detail: "branch protection",
    });
    useGithubStore.setState({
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
    expect(useGithubStore.getState().detail?.state).toBe("OPEN");
  });

  it("closes the PR after confirmation", async () => {
    vi.mocked(ghApi.ghPrClose).mockResolvedValue(undefined);
    useGithubStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, headRefName: "feat/login" }),
    });
    render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "关闭 PR" }));
    fireEvent.click(screen.getByRole("button", { name: "确认关闭" }));
    await waitFor(() =>
      expect(ghApi.ghPrClose).toHaveBeenCalledWith(
        "/repo",
        12,
        false,
        "feat/login"
      )
    );
  });

  it("reopens a closed PR and marks a draft ready", async () => {
    vi.mocked(ghApi.ghPrReopen).mockResolvedValue(undefined);
    vi.mocked(ghApi.ghPrReady).mockResolvedValue(undefined);
    useGithubStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, state: "CLOSED" }),
    });
    const { rerender } = render(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "重新打开" }));
    await waitFor(() =>
      expect(ghApi.ghPrReopen).toHaveBeenCalledWith("/repo", 12)
    );

    useGithubStore.setState({
      activePrTab: 12,
      detail: prDetail({ number: 12, isDraft: true }),
    });
    rerender(<PrMergeBox worktreePath="/repo" />);
    fireEvent.click(screen.getByRole("button", { name: "标记为可审阅" }));
    await waitFor(() =>
      expect(ghApi.ghPrReady).toHaveBeenCalledWith("/repo", 12)
    );
  });
});

describe("PrMergeBox fork pull requests", () => {
  it("hides the delete-branch checkbox for fork PRs", () => {
    useGithubStore.setState({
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
