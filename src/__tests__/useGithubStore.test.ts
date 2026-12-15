import { describe, it, expect, vi, beforeEach } from "vitest";
import { useGithubStore } from "../store/useGithubStore";
import * as ghApi from "../api/github";
import { prSummary, prDetail } from "./helpers";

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
  useGithubStore.getState().reset();
});

describe("useGithubStore", () => {
  it("loadPrs loads repo info and the list for the current filter", async () => {
    vi.mocked(ghApi.ghRepoInfo).mockResolvedValue({
      host: "github.com",
      owner: "o",
      name: "r",
    });
    vi.mocked(ghApi.ghPrList).mockResolvedValue([prSummary({ number: 12 })]);
    await useGithubStore.getState().loadPrs("/repo");
    expect(useGithubStore.getState().prs.map((p) => p.number)).toEqual([12]);
    expect(useGithubStore.getState().repoInfo?.owner).toBe("o");
    expect(ghApi.ghPrList).toHaveBeenCalledWith("/repo", "open");
  });

  it("loadPrs records gh_not_github_repo without throwing", async () => {
    vi.mocked(ghApi.ghRepoInfo).mockRejectedValue({ code: "gh_not_github_repo" });
    await expect(useGithubStore.getState().loadPrs("/repo")).resolves.toBeUndefined();
    expect(useGithubStore.getState().repoError?.code).toBe("gh_not_github_repo");
    expect(useGithubStore.getState().prs).toEqual([]);
  });

  it("setPrFilter reloads the list with the new state", async () => {
    vi.mocked(ghApi.ghRepoInfo).mockResolvedValue({
      host: "github.com",
      owner: "o",
      name: "r",
    });
    vi.mocked(ghApi.ghPrList).mockResolvedValue([]);
    await useGithubStore.getState().setPrFilter("closed", "/repo");
    expect(ghApi.ghPrList).toHaveBeenLastCalledWith("/repo", "closed");
    expect(useGithubStore.getState().prFilter).toBe("closed");
  });

  it("openPr adds a tab and loads detail and diff", async () => {
    vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
    vi.mocked(ghApi.ghPrDiff).mockResolvedValue("diff --git a/a.ts b/a.ts\n");
    await useGithubStore.getState().openPr("/repo", 12);
    const state = useGithubStore.getState();
    expect(state.openPrTabs).toEqual([12]);
    expect(state.activePrTab).toBe(12);
    expect(state.detail?.number).toBe(12);
    expect(state.diffText).toContain("diff --git");
  });

  it("closePrTab activates the neighbour and clears detail when closing the active tab", async () => {
    vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
    vi.mocked(ghApi.ghPrDiff).mockResolvedValue("");
    await useGithubStore.getState().openPr("/repo", 12);
    await useGithubStore.getState().openPr("/repo", 14);
    useGithubStore.getState().closePrTab(14);
    expect(useGithubStore.getState().activePrTab).toBe(12);
    expect(useGithubStore.getState().detail).toBeNull();
    useGithubStore.getState().closePrTab(12);
    expect(useGithubStore.getState().activePrTab).toBeNull();
    expect(useGithubStore.getState().openPrTabs).toEqual([]);
  });

  it("syncWorktree resets per-repo PR state but keeps the global gh status", () => {
    useGithubStore.setState({
      loadedWorktree: "/repo-a",
      status: { installed: true, version: "2.73.0", tooOld: false, auth: { hosts: [] } },
      prs: [prSummary({ number: 12 })],
      openPrTabs: [12],
      activePrTab: 12,
      detail: prDetail({ number: 12 }),
    });
    useGithubStore.getState().syncWorktree("/repo-a");
    expect(useGithubStore.getState().activePrTab).toBe(12);

    useGithubStore.getState().syncWorktree("/repo-b");
    const state = useGithubStore.getState();
    expect(state.loadedWorktree).toBe("/repo-b");
    expect(state.prs).toEqual([]);
    expect(state.openPrTabs).toEqual([]);
    expect(state.activePrTab).toBeNull();
    expect(state.detail).toBeNull();
    expect(state.status?.version).toBe("2.73.0");
  });

  it("openPr clears another PR's detail while the new one loads", async () => {
    vi.mocked(ghApi.ghPrDiff).mockResolvedValue("");
    vi.mocked(ghApi.ghPrView).mockResolvedValue(prDetail({ number: 12 }));
    await useGithubStore.getState().openPr("/repo", 12);
    let resolveSecond: (detail: ReturnType<typeof prDetail>) => void = () => {};
    vi.mocked(ghApi.ghPrView).mockImplementation(
      () => new Promise((resolve) => { resolveSecond = resolve; })
    );
    const pending = useGithubStore.getState().openPr("/repo", 14);
    expect(useGithubStore.getState().detail).toBeNull();
    expect(useGithubStore.getState().detailLoading).toBe(true);
    resolveSecond(prDetail({ number: 14 }));
    await pending;
    expect(useGithubStore.getState().detail?.number).toBe(14);
  });
});
