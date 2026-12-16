export type ProviderKind = "github" | "gitee" | "gitlab";

export interface ProviderCapabilities {
  reviews: boolean;
  inlineComments: boolean;
  checks: boolean;
  draft: boolean;
  readyForReview: boolean;
  deleteBranch: boolean;
  mergeMethods: string[];
}

export interface RepoInfo {
  provider: ProviderKind;
  host: string;
  owner: string;
  name: string;
  path: string;
  capabilities: ProviderCapabilities;
}

export interface ProviderCredentialStatus {
  provider: ProviderKind;
  host: string;
  hasToken: boolean;
  tokenMasked: string | null;
}

export interface ProviderTestResult {
  login: string;
}

export interface GhAccount {
  login: string;
  active: boolean;
  source: "keyring" | "plainText" | "environment" | "unknown";
  tokenMasked: string | null;
  scopes: string[];
  missingRepoScope: boolean;
  problem: string | null;
}

export interface AuthHost {
  host: string;
  accounts: GhAccount[];
}

export interface AuthStatus {
  hosts: AuthHost[];
}

export interface GhStatus {
  installed: boolean;
  version: string | null;
  tooOld: boolean;
  auth: AuthStatus;
}

export interface PrChecksSummary {
  passing: number;
  failing: number;
  pending: number;
  total: number;
}

export type PrState = "OPEN" | "CLOSED" | "MERGED";
export type PrFilter = "open" | "closed" | "merged" | "all";
export type ReviewVerdict = "approve" | "requestChanges" | "comment";
export type MergeMethod = "merge" | "squash" | "rebase";

export interface PrSummary {
  number: number;
  title: string;
  state: PrState;
  isDraft: boolean;
  author: string;
  headRefName: string;
  baseRefName: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  reviewDecision: string | null;
  mergeable: string | null;
  checksSummary: PrChecksSummary;
}

export interface PrCommit {
  oid: string;
  headline: string;
  author: string | null;
  date: string | null;
}

export interface PrFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface PrComment {
  author: string;
  body: string;
  createdAt: string;
}

export interface PrReview {
  author: string;
  state: string;
  body: string;
  submittedAt: string | null;
}

export interface PrThreadComment {
  id: string;
  databaseId: number | null;
  author: string;
  body: string;
  createdAt: string;
}

export interface PrThread {
  id: string;
  path: string;
  line: number | null;
  side: "RIGHT" | "LEFT";
  isResolved: boolean;
  isOutdated: boolean;
  comments: PrThreadComment[];
}

export interface PrCheck {
  name: string;
  state: string;
  bucket: "pass" | "fail" | "pending" | "skipping";
  link: string | null;
  description: string | null;
  workflow: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface PrDetail extends PrSummary {
  body: string;
  headRefOid: string;
  mergeStateStatus: string | null;
  isCrossRepository: boolean;
  commits: PrCommit[];
  files: PrFile[];
  comments: PrComment[];
  reviews: PrReview[];
  threads: PrThread[];
  checks: PrCheck[];
}

export interface PrPrefill {
  title: string;
  body: string;
  base: string;
  baseOptions: string[];
  headPushed: boolean;
}

export interface PrCreateInput {
  base: string;
  head: string;
  title: string;
  body: string;
  draft: boolean;
}

export interface PrCommentInput {
  body: string;
  commitId?: string | null;
  path?: string | null;
  line?: number | null;
  side?: "RIGHT" | "LEFT" | null;
  replyToCommentId?: number | null;
}
