import { create } from "zustand";
import { useJustGitStore } from "./useJustGitStore";
import * as prerefApi from "../api/provider";
import * as ghApi from "../api/github";
import type { ApiError } from "../types/git";
import type {
  GhStatus,
  PrDetail,
  PrFilter,
  PrSummary,
  RepoInfo,
} from "../types/provider";

function toApiError(error: unknown): ApiError {
  if (typeof error === "object" && error !== null && "code" in error) {
    return error as ApiError;
  }
  return { code: "gh_command_failed", detail: String(error) };
}

export interface PrState {
  loadedWorktree: string | null;
  status: GhStatus | null;
  statusLoading: boolean;
  statusError: ApiError | null;
  repoInfo: RepoInfo | null;
  repoError: ApiError | null;
  prs: PrSummary[];
  prFilter: PrFilter;
  prsLoading: boolean;
  listError: ApiError | null;
  branchPr: PrSummary | null;
  branchPrBranch: string | null;
  openPrTabs: number[];
  activePrTab: number | null;
  detail: PrDetail | null;
  detailLoading: boolean;
  detailError: ApiError | null;
  diffText: string | null;
  syncWorktree: (worktreePath: string) => void;
  loadStatus: () => Promise<void>;
  loadPrs: (worktreePath: string) => Promise<void>;
  setPrFilter: (filter: PrFilter, worktreePath: string) => Promise<void>;
  loadBranchPr: (worktreePath: string, branch: string | null) => Promise<void>;
  openPr: (worktreePath: string, number: number) => Promise<void>;
  refreshActivePr: (worktreePath: string) => Promise<void>;
  closePrTab: (number: number) => void;
  setActivePrTab: (number: number | null) => void;
  reset: () => void;
}

const initialState = {
  loadedWorktree: null as string | null,
  status: null as GhStatus | null,
  statusLoading: false,
  statusError: null as ApiError | null,
  repoInfo: null as RepoInfo | null,
  repoError: null as ApiError | null,
  prs: [] as PrSummary[],
  prFilter: "open" as PrFilter,
  prsLoading: false,
  listError: null as ApiError | null,
  branchPr: null as PrSummary | null,
  branchPrBranch: null as string | null,
  openPrTabs: [] as number[],
  activePrTab: null as number | null,
  detail: null as PrDetail | null,
  detailLoading: false,
  detailError: null as ApiError | null,
  diffText: null as string | null,
};

export const usePrStore = create<PrState>((set, get) => ({
  ...initialState,

  syncWorktree: (worktreePath) => {
    if (get().loadedWorktree === worktreePath) return;
    set({
      ...initialState,
      loadedWorktree: worktreePath,
      status: get().status,
      statusError: get().statusError,
    });
  },

  loadStatus: async () => {
    set({ statusLoading: true, statusError: null });
    try {
      const status = await ghApi.ghStatus();
      set({ status, statusLoading: false });
    } catch (error) {
      set({ statusError: toApiError(error), statusLoading: false });
    }
  },

  loadPrs: async (worktreePath) => {
    set({ prsLoading: true, repoError: null, listError: null });
    try {
      const repoInfo = await prerefApi.repoInfo(worktreePath);
      set({ repoInfo });
    } catch (error) {
      set({
        repoInfo: null,
        repoError: toApiError(error),
        prs: [],
        prsLoading: false,
      });
      return;
    }
    try {
      const prs = (await prerefApi.prList(worktreePath, get().prFilter)) ?? [];
      set({ prs, prsLoading: false });
    } catch (error) {
      set({ listError: toApiError(error), prs: [], prsLoading: false });
    }
  },

  setPrFilter: async (filter, worktreePath) => {
    set({ prFilter: filter });
    await get().loadPrs(worktreePath);
  },

  loadBranchPr: async (worktreePath, branch) => {
    if (!branch) {
      set({ branchPr: null, branchPrBranch: null });
      return;
    }
    try {
      const pr = (await prerefApi.prForBranch(worktreePath, branch)) ?? null;
      set({ branchPr: pr, branchPrBranch: branch });
    } catch {
      set({ branchPr: null, branchPrBranch: branch });
    }
  },

  openPr: async (worktreePath, number) => {
    set((state) => {
      const sameDetail = state.detail?.number === number;
      return {
        openPrTabs: state.openPrTabs.includes(number)
          ? state.openPrTabs
          : [...state.openPrTabs, number],
        activePrTab: number,
        // never leave another PR's detail actionable while the new one loads
        detail: sameDetail ? state.detail : null,
        diffText: sameDetail ? state.diffText : null,
        detailLoading: true,
        detailError: null,
      };
    });
    try {
      const [detail, diffText] = await Promise.all([
        prerefApi.prView(worktreePath, number),
        prerefApi.prDiff(worktreePath, number),
      ]);
      if (get().activePrTab !== number) return;
      set({ detail, diffText, detailLoading: false });
    } catch (error) {
      if (get().activePrTab !== number) return;
      set({
        detailError: toApiError(error),
        detail: null,
        detailLoading: false,
      });
    }
  },

  refreshActivePr: async (worktreePath) => {
    const number = get().activePrTab;
    if (number == null) return;
    try {
      const [detail, diffText] = await Promise.all([
        prerefApi.prView(worktreePath, number),
        prerefApi.prDiff(worktreePath, number),
      ]);
      if (get().activePrTab !== number) return;
      set({ detail, diffText, detailError: null, detailLoading: false });
    } catch (error) {
      if (get().activePrTab !== number) return;
      set({ detailError: toApiError(error), detailLoading: false });
    }
  },

  closePrTab: (number) =>
    set((state) => {
      const index = state.openPrTabs.indexOf(number);
      const openPrTabs = state.openPrTabs.filter((n) => n !== number);
      if (state.activePrTab !== number) {
        return { openPrTabs };
      }
      const activePrTab =
        openPrTabs[Math.min(index, openPrTabs.length - 1)] ?? null;
      return {
        openPrTabs,
        activePrTab,
        detail: null,
        detailError: null,
        detailLoading: false,
        diffText: null,
      };
    }),

  setActivePrTab: (number) => {
    const state = get();
    if (state.activePrTab === number) return;
    set({ activePrTab: number, detail: null, detailError: null, diffText: null });
  },

  reset: () => set({ ...initialState }),
}));

/** gh remote writes are recorded in the CLI log store; reload it so the log drawer shows them. */
export function reloadCliLogs(): void {
  void useJustGitStore.getState().loadCliLogs();
}
