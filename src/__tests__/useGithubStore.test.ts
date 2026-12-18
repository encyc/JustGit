import { describe, it, expect, vi, beforeEach } from "vitest";
import { usePrStore } from "../store/usePrStore";
import * as prApi from "../api/provider";
import { prSummary, prDetail } from "./helpers";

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
  usePrStore.getState().reset();
});

describe("usePrStore", () => {
  it("loadPrs loads repo info and the list for the current filter", async () => {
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
    vi.mocked(prApi.prList).mockResolvedValue([prSummary({ number: 12 })]);
    await usePrStore.getState().loadPrs("/repo");
    expect(usePrStore.getState().prs.map((p) => p.number)).toEqual([12]);
    expect(usePrStore.getState().repoInfo?.owner).toBe("o");
    expect(prApi.prList).toHaveBeenCalledWith("/repo", "open");
  });

  it("loadPrs records gh_not_github_repo without throwing", async () => {
    vi.mocked(prApi.repoInfo).mockRejectedValue({ code: "gh_not_github_repo" });
    await expect(usePrStore.getState().loadPrs("/repo")).resolves.toBeUndefined();
    expect(usePrStore.getState().repoError?.code).toBe("gh_not_github_repo");
    expect(usePrStore.getState().prs).toEqual([]);
  });

  it("setPrFilter reloads the list with the new state", async () => {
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
    await usePrStore.getState().setPrFilter("closed", "/repo");
    expect(prApi.prList).toHaveBeenLastCalledWith("/repo", "closed");
    expect(usePrStore.getState().prFilter).toBe("closed");
  });

  it("openPr adds a tab and loads detail and diff", async () => {
    vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
    vi.mocked(prApi.prDiff).mockResolvedValue("diff --git a/a.ts b/a.ts\n");
    await usePrStore.getState().openPr("/repo", 12);
    const state = usePrStore.getState();
    expect(state.openPrTabs).toEqual([12]);
    expect(state.activePrTab).toBe(12);
    expect(state.detail?.number).toBe(12);
    expect(state.diffText).toContain("diff --git");
  });

  it("closePrTab activates the neighbour and clears detail when closing the active tab", async () => {
    vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
    vi.mocked(prApi.prDiff).mockResolvedValue("");
    await usePrStore.getState().openPr("/repo", 12);
    await usePrStore.getState().openPr("/repo", 14);
    usePrStore.getState().closePrTab(14);
    expect(usePrStore.getState().activePrTab).toBe(12);
    expect(usePrStore.getState().detail).toBeNull();
    usePrStore.getState().closePrTab(12);
    expect(usePrStore.getState().activePrTab).toBeNull();
    expect(usePrStore.getState().openPrTabs).toEqual([]);
  });

  it("syncWorktree resets per-repo PR state but keeps the global gh status", () => {
    usePrStore.setState({
      loadedWorktree: "/repo-a",
      status: { installed: true, version: "2.73.0", tooOld: false, auth: { hosts: [] } },
      prs: [prSummary({ number: 12 })],
      openPrTabs: [12],
      activePrTab: 12,
      detail: prDetail({ number: 12 }),
    });
    usePrStore.getState().syncWorktree("/repo-a");
    expect(usePrStore.getState().activePrTab).toBe(12);

    usePrStore.getState().syncWorktree("/repo-b");
    const state = usePrStore.getState();
    expect(state.loadedWorktree).toBe("/repo-b");
    expect(state.prs).toEqual([]);
    expect(state.openPrTabs).toEqual([]);
    expect(state.activePrTab).toBeNull();
    expect(state.detail).toBeNull();
    expect(state.status?.version).toBe("2.73.0");
  });

  it("openPr clears another PR's detail while the new one loads", async () => {
    vi.mocked(prApi.prDiff).mockResolvedValue("");
    vi.mocked(prApi.prView).mockResolvedValue(prDetail({ number: 12 }));
    await usePrStore.getState().openPr("/repo", 12);
    let resolveSecond: (detail: ReturnType<typeof prDetail>) => void = () => {};
    vi.mocked(prApi.prView).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve;
        }),
    );
    const pending = usePrStore.getState().openPr("/repo", 14);
    expect(usePrStore.getState().detail).toBeNull();
    expect(usePrStore.getState().detailLoading).toBe(true);
    resolveSecond(prDetail({ number: 14 }));
    await pending;
    expect(usePrStore.getState().detail?.number).toBe(14);
  });
});
