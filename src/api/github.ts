import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AuthStatus,
  GhRepoInfo,
  GhStatus,
  MergeMethod,
  PrCommentInput,
  PrCreateInput,
  PrDetail,
  PrFilter,
  PrPrefill,
  PrSummary,
  ReviewVerdict,
} from "../types/github";

// ---- gh install / auth -----------------------------------------------------

export const ghStatus = (): Promise<GhStatus> => invoke("gh_status");

export const ghAuthStatus = (): Promise<AuthStatus> => invoke("gh_auth_status");

export const ghAuthLogin = (host: string): Promise<AuthStatus> =>
  invoke("gh_auth_login", { host });

export const ghAuthCancel = (): Promise<void> => invoke("gh_auth_cancel");

export const ghAuthLogout = (host: string, login: string): Promise<AuthStatus> =>
  invoke("gh_auth_logout", { host, login });

export const ghAuthSwitch = (host: string, login: string): Promise<AuthStatus> =>
  invoke("gh_auth_switch", { host, login });

export const openExternal = (url: string): Promise<void> =>
  invoke("open_external", { url });

/** One-time code emitted while `gh auth login` waits for the browser flow. */
export function onGhAuthCode(
  handler: (payload: { host: string; code: string }) => void
): Promise<() => void> {
  return listen<{ host: string; code: string }>("gh-auth-code", (event) =>
    handler(event.payload)
  );
}

// ---- PR reads --------------------------------------------------------------

export const ghRepoInfo = (worktreePath: string): Promise<GhRepoInfo> =>
  invoke("gh_repo_info", { worktreePath });

export const ghPrList = (
  worktreePath: string,
  filter: PrFilter,
  limit?: number
): Promise<PrSummary[]> =>
  invoke("gh_pr_list", { worktreePath, filter, limit });

export const ghPrForBranch = (
  worktreePath: string,
  branch: string
): Promise<PrSummary | null> =>
  invoke("gh_pr_for_branch", { worktreePath, branch });

export const ghPrView = (worktreePath: string, number: number): Promise<PrDetail> =>
  invoke("gh_pr_view", { worktreePath, number });

export const ghPrDiff = (worktreePath: string, number: number): Promise<string> =>
  invoke("gh_pr_diff", { worktreePath, number });

export const ghPrPrefill = (
  worktreePath: string,
  branch: string
): Promise<PrPrefill> => invoke("gh_pr_prefill", { worktreePath, branch });

// ---- PR writes -------------------------------------------------------------

export const ghPrCreate = (
  worktreePath: string,
  input: PrCreateInput
): Promise<PrSummary> => invoke("gh_pr_create", { worktreePath, input });

export const ghPrComment = (
  worktreePath: string,
  number: number,
  input: PrCommentInput
): Promise<void> => invoke("gh_pr_comment", { worktreePath, number, input });

export const ghPrResolveThread = (
  worktreePath: string,
  threadId: string,
  resolved: boolean
): Promise<void> =>
  invoke("gh_pr_resolve_thread", { worktreePath, threadId, resolved });

export const ghPrReview = (
  worktreePath: string,
  number: number,
  verdict: ReviewVerdict,
  body?: string
): Promise<void> =>
  invoke("gh_pr_review", { worktreePath, number, verdict, body: body ?? null });

export const ghPrMerge = (
  worktreePath: string,
  number: number,
  method: MergeMethod,
  deleteBranch: boolean,
  headBranch: string
): Promise<void> =>
  invoke("gh_pr_merge", { worktreePath, number, method, deleteBranch, headBranch });

export const ghPrClose = (
  worktreePath: string,
  number: number,
  deleteBranch: boolean,
  headBranch: string
): Promise<void> =>
  invoke("gh_pr_close", { worktreePath, number, deleteBranch, headBranch });

export const ghPrReopen = (worktreePath: string, number: number): Promise<void> =>
  invoke("gh_pr_reopen", { worktreePath, number });

export const ghPrReady = (worktreePath: string, number: number): Promise<void> =>
  invoke("gh_pr_ready", { worktreePath, number });
