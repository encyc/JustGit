import { invoke } from "@tauri-apps/api/core";
import type {
  MergeMethod,
  PrCommentInput,
  PrCreateInput,
  PrDetail,
  PrFilter,
  PrPrefill,
  PrSummary,
  ProviderCredentialStatus,
  ProviderKind,
  ProviderTestResult,
  RepoInfo,
  ReviewVerdict,
} from "../types/provider";

export const repoInfo = (worktreePath: string): Promise<RepoInfo> =>
  invoke("repo_info", { worktreePath });

export const prList = (
  worktreePath: string,
  filter: PrFilter,
  limit?: number
): Promise<PrSummary[]> =>
  invoke("pr_list", { worktreePath, filter, limit });

export const prForBranch = (
  worktreePath: string,
  branch: string
): Promise<PrSummary | null> =>
  invoke("pr_for_branch", { worktreePath, branch });

export const prView = (
  worktreePath: string,
  number: number
): Promise<PrDetail> => invoke("pr_view", { worktreePath, number });

export const prDiff = (worktreePath: string, number: number): Promise<string> =>
  invoke("pr_diff", { worktreePath, number });

export const prPrefill = (
  worktreePath: string,
  branch: string
): Promise<PrPrefill> => invoke("pr_prefill", { worktreePath, branch });

export const prCreate = (
  worktreePath: string,
  input: PrCreateInput
): Promise<PrSummary> => invoke("pr_create", { worktreePath, input });

export const prComment = (
  worktreePath: string,
  number: number,
  input: PrCommentInput
): Promise<void> => invoke("pr_comment", { worktreePath, number, input });

export const prResolveThread = (
  worktreePath: string,
  threadId: string,
  resolved: boolean
): Promise<void> =>
  invoke("pr_resolve_thread", { worktreePath, threadId, resolved });

export const prReview = (
  worktreePath: string,
  number: number,
  verdict: ReviewVerdict,
  body?: string
): Promise<void> =>
  invoke("pr_review", { worktreePath, number, verdict, body: body ?? null });

export const prMerge = (
  worktreePath: string,
  number: number,
  method: MergeMethod,
  deleteBranch: boolean,
  headBranch: string
): Promise<void> =>
  invoke("pr_merge", { worktreePath, number, method, deleteBranch, headBranch });

export const prClose = (
  worktreePath: string,
  number: number,
  deleteBranch: boolean,
  headBranch: string
): Promise<void> =>
  invoke("pr_close", { worktreePath, number, deleteBranch, headBranch });

export const prReopen = (
  worktreePath: string,
  number: number
): Promise<void> => invoke("pr_reopen", { worktreePath, number });

export const prReady = (worktreePath: string, number: number): Promise<void> =>
  invoke("pr_ready", { worktreePath, number });

// ---- Provider credentials --------------------------------------------------

export const providerCredentials = (): Promise<ProviderCredentialStatus[]> =>
  invoke("provider_credentials");

export const providerSaveToken = (
  provider: ProviderKind,
  host: string,
  token: string
): Promise<ProviderCredentialStatus[]> =>
  invoke("provider_save_token", { provider, host, token });

export const providerClearToken = (
  provider: ProviderKind,
  host: string
): Promise<ProviderCredentialStatus[]> =>
  invoke("provider_clear_token", { provider, host });

export const providerTestToken = (
  provider: ProviderKind,
  host: string,
  token: string
): Promise<ProviderTestResult> =>
  invoke("provider_test_token", { provider, host, token });
