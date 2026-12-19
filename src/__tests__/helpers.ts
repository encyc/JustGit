import { fireEvent } from "@testing-library/react";
import type { ExecutionSnapshot, PlanOutcome, RepoSnapshot } from "../types/git";
import type { PrDetail, PrPrefill, PrSummary } from "../types/provider";

/** Smallest RepoSnapshot a write outcome can carry in tests. */
export function emptySnapshot(repoPath = "/repo"): RepoSnapshot {
  return {
    repoPath,
    commonDir: `${repoPath}/.git`,
    worktrees: [],
    branches: [],
    commits: [],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

export function executionSnapshot(overrides: Partial<ExecutionSnapshot> = {}): ExecutionSnapshot {
  return {
    sessionId: "s",
    state: "completed",
    currentIndex: 0,
    totalSteps: 1,
    conflictedFiles: [],
    warnings: [],
    canUndo: false,
    ...overrides,
  };
}

/** The outcome a write command returns: execution + converged snapshot + logs. */
export function planOutcome(
  snapshot: RepoSnapshot = emptySnapshot(),
  execution: Partial<ExecutionSnapshot> = {},
): PlanOutcome {
  return {
    execution: executionSnapshot(execution),
    snapshot,
    logs: [],
  };
}

export function prSummary(overrides: Partial<PrSummary> = {}): PrSummary {
  return {
    number: 12,
    title: "Add login",
    state: "OPEN",
    isDraft: false,
    author: "encyc",
    headRefName: "feat/login",
    baseRefName: "main",
    url: "https://github.com/o/r/pull/12",
    createdAt: "2026-12-14T10:00:00Z",
    updatedAt: "2026-12-15T10:00:00Z",
    reviewDecision: null,
    mergeable: "MERGEABLE",
    checksSummary: { passing: 0, failing: 0, pending: 0, total: 0 },
    ...overrides,
  };
}

export function prDetail(overrides: Partial<PrDetail> = {}): PrDetail {
  return {
    ...prSummary(),
    body: "",
    headRefOid: "sha",
    mergeStateStatus: "CLEAN",
    isCrossRepository: false,
    commits: [],
    files: [],
    comments: [],
    reviews: [],
    threads: [],
    checks: [],
    ...overrides,
  };
}

export function prPrefill(overrides: Partial<PrPrefill> = {}): PrPrefill {
  return {
    title: "feat: add login",
    body: "- feat: add login",
    base: "main",
    baseOptions: ["main", "develop"],
    headPushed: true,
    ...overrides,
  };
}

/**
 * Drags a resizable pane's separator from `fromX` to `toX`. jsdom has no
 * PointerEvent, so the pointer events travel as mouse events carrying the
 * same button / clientX and no pointerId.
 */
export function dragSeparator(separator: HTMLElement, fromX: number, toX: number) {
  const pointer = (type: string, clientX: number) =>
    fireEvent(
      separator,
      new MouseEvent(type, {
        button: 0,
        clientX,
        bubbles: true,
        cancelable: true,
      }),
    );
  pointer("pointerdown", fromX);
  pointer("pointermove", toX);
  pointer("pointerup", toX);
}

/**
 * Matches an element whose full text, including syntax-highlighting token
 * spans, is exactly `text`. Plain `getByText` only compares an element's own
 * text nodes, so it cannot see through highlight.js spans.
 */
export function textContentIs(text: string) {
  const expected = text.replace(/\s+/g, " ").trim();
  return (_content: string, element: Element | null) =>
    element !== null && (element.textContent ?? "").replace(/\s+/g, " ").trim() === expected;
}
