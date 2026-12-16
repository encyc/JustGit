import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PrView } from "../components/pr/PrView";
import { WorkspaceTabs } from "../components/WorkspaceTabs";
import { usePrStore } from "../store/usePrStore";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import * as prApi from "../api/provider";
import { prDetail } from "./helpers";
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
  vi.mocked(tauriApi.openExternal).mockResolvedValue(undefined);
  vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
  vi.mocked(prApi.prDiff).mockResolvedValue("");
});

describe("PrView", () => {
  it("shows the PR header and switches between conversation and commits", () => {
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({
        number: 12,
        title: "Add login",
        commits: [
          {
            oid: "abc1234def",
            headline: "feat: add login form",
            author: "alice",
            date: "2026-12-14T10:00:00Z",
          },
        ],
      }),
    });
    render(<PrView worktreePath="/repo" />);
    expect(screen.getByText("#12 Add login")).toBeInTheDocument();
    expect(screen.getByTestId("pr-state")).toHaveTextContent("Open");
    fireEvent.click(screen.getByRole("tab", { name: /提交/ }));
    expect(screen.getByText("feat: add login form")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "在 GitHub 打开" }));
    expect(tauriApi.openExternal).toHaveBeenCalledWith(
      "https://github.com/o/r/pull/12"
    );
  });

  it("renders the description and the timeline comments as markdown", () => {
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({
        number: 12,
        body: "# Why\nhello",
        comments: [{ author: "alice", body: "**lgtm**", createdAt: "t1" }],
      }),
    });
    render(<PrView worktreePath="/repo" />);
    expect(screen.getByRole("heading", { name: "Why" })).toBeInTheDocument();
    expect(screen.getByText("lgtm")).toBeInTheDocument();
    expect(screen.getByText("alice")).toBeInTheDocument();
  });
});

describe("WorkspaceTabs", () => {
  it("switches between the workspace tab and a PR tab", () => {
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: prDetail({ number: 12, title: "Add login" }),
    });
    render(
      <WorkspaceTabs worktreePath="/repo">
        <div data-testid="workspace-content">ws</div>
      </WorkspaceTabs>
    );
    expect(screen.getByTestId("workspace-content")).toBeInTheDocument();
    expect(screen.getByText("#12 Add login")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "工作区" }));
    expect(usePrStore.getState().activePrTab).toBeNull();
  });

  it("closes a PR tab from the tab strip", () => {
    usePrStore.setState({ activePrTab: null, openPrTabs: [12] });
    render(
      <WorkspaceTabs worktreePath="/repo">
        <div>ws</div>
      </WorkspaceTabs>
    );
    fireEvent.click(screen.getByRole("button", { name: "关闭 PR #12" }));
    expect(usePrStore.getState().openPrTabs).toEqual([]);
  });
});

describe("PrView detail errors", () => {
  it("shows the error with a retry button that reloads the PR", async () => {
    usePrStore.setState({
      activePrTab: 12,
      openPrTabs: [12],
      detail: null,
      detailError: { code: "gh_command_failed", detail: "network down" },
      detailLoading: false,
    });
    vi.mocked(prApi.prView).mockResolvedValue(
      prDetail({ number: 12, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })
    );
    vi.mocked(prApi.prDiff).mockResolvedValue("");
    render(<PrView worktreePath="/repo" />);
    expect(screen.getByTestId("pr-detail-error")).toHaveTextContent("network down");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() =>
      expect(prApi.prView).toHaveBeenCalledWith("/repo", 12)
    );
    expect(
      await screen.findByRole("heading", { name: /#12/ })
    ).toBeInTheDocument();
  });
});
