import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Code2,
  Columns2,
  FileWarning,
  GitMerge,
  Loader2,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getConflictStages, getConflicts, resolveConflictFile } from "../api/tauri";
import { useI18n } from "../i18n/useI18n";
import { useJustGitStore } from "../store/useJustGitStore";
import type { ConflictFileSummary, ConflictStages } from "../types/git";
import {
  buildMergedText,
  type ConflictHunk,
  type HunkChoice,
  type HunkResolution,
  parseConflictSegments,
  resolveHunkLines,
} from "../utils/conflicts";
import { highlightToHtml, languageForPath } from "../utils/highlight";
import { ResizableRail, usePaneWidth } from "./ResizableRail";

type ViewMode = "hunks" | "compare" | "editor";

/** One side of the conflict, highlighted as the language of the file. */
function StageBlock({
  text,
  fallback,
  language,
  className,
}: {
  text: string | null;
  fallback: string;
  language: string | null;
  className: string;
}) {
  if (text === null) {
    return <pre className={className}>{fallback}</pre>;
  }
  return (
    <pre
      className={className}
      dangerouslySetInnerHTML={{ __html: highlightToHtml(text, language) }}
    />
  );
}

function CodeLines({
  lines,
  language,
  emptyLabel,
}: {
  lines: string[];
  language: string | null;
  emptyLabel?: string;
}) {
  if (lines.length === 0) {
    return (
      <div className="px-3 py-2 text-[11.5px] italic text-ink-dim">{emptyLabel ?? "(empty)"}</div>
    );
  }
  return (
    <pre
      className="px-3 py-2 text-[12px] leading-[19px] font-mono text-ink overflow-x-auto"
      dangerouslySetInnerHTML={{
        __html: highlightToHtml(lines.join("\n"), language),
      }}
    />
  );
}

const CONTEXT_KEEP = 3;

export function ConflictResolver() {
  const {
    execution,
    activeWorktreePath,
    continueAfterConflict,
    abortCurrentStep,
    rollbackWholePlan,
    refreshRepo,
  } = useJustGitStore();
  const { t } = useI18n();
  const filesPane = usePaneWidth("conflictFiles");

  const worktreePath = execution?.activeWorktree ?? activeWorktreePath ?? "";
  const [files, setFiles] = useState<ConflictFileSummary[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [stages, setStages] = useState<ConflictStages | null>(null);
  const language = languageForPath(stages?.path ?? null);

  const [viewMode, setViewMode] = useState<ViewMode>("hunks");
  const [showBase, setShowBase] = useState(false);
  const [resultText, setResultText] = useState("");
  const [manualResultDirty, setManualResultDirty] = useState(false);
  const [resultTouched, setResultTouched] = useState(false);
  const [hunkResolutions, setHunkResolutions] = useState<Record<number, HunkResolution>>({});
  const [editingHunkId, setEditingHunkId] = useState<number | null>(null);
  const [expandedContexts, setExpandedContexts] = useState<Record<number, boolean>>({});
  const [rollbackConfirm, setRollbackConfirm] = useState(false);
  const [busyAction, setBusyAction] = useState<"resolve" | "continue" | "abort" | "exit" | null>(
    null,
  );

  const loadConflicts = async () => {
    if (!worktreePath) return;
    const list = await getConflicts(worktreePath);
    setFiles(list);
    setSelectedFile((prev) =>
      prev && list.some((f) => f.path === prev) ? prev : (list[0]?.path ?? null),
    );
  };

  // A cherry-pick sequence can stop again on a later commit within the same
  // journal step: the conflicted files and their stages change without the
  // index moving, so the stop itself is part of the reload key.
  const conflictedKey = (execution?.conflictedFiles ?? []).join("|");
  const conflictedCommit =
    execution?.cherryPickProgress?.find((p) => p.status === "conflicted")?.hash ?? "";
  const conflictStamp = `${execution?.currentIndex ?? 0}:${conflictedKey}:${conflictedCommit}`;

  useEffect(() => {
    void loadConflicts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktreePath, execution?.sessionId, conflictStamp]);

  useEffect(() => {
    if (!worktreePath || !selectedFile) {
      setStages(null);
      setResultText("");
      setManualResultDirty(false);
      setResultTouched(false);
      setHunkResolutions({});
      setEditingHunkId(null);
      setExpandedContexts({});
      return;
    }
    void getConflictStages(worktreePath, selectedFile).then((st) => {
      setStages(st);
      setResultText(st.working ?? st.current ?? st.incoming ?? "");
      setManualResultDirty(false);
      setResultTouched(false);
      setHunkResolutions({});
      setEditingHunkId(null);
      setExpandedContexts({});
    });
  }, [worktreePath, selectedFile, conflictStamp]);

  const segments = useMemo(() => parseConflictSegments(stages?.working ?? ""), [stages?.working]);

  const conflictHunks = useMemo(
    () =>
      segments
        .filter((seg): seg is { kind: "conflict"; hunk: ConflictHunk } => seg.kind === "conflict")
        .map((seg) => seg.hunk),
    [segments],
  );

  const applyHunkChoice = (hunk: ConflictHunk, choice: HunkChoice, customText?: string) => {
    if (manualResultDirty) return;
    const next: Record<number, HunkResolution> = {
      ...hunkResolutions,
      [hunk.id]: { choice, customText },
    };
    setHunkResolutions(next);
    setResultText(buildMergedText(segments, next));
    setResultTouched(true);
    if (choice !== "custom") setEditingHunkId(null);
  };

  const resetHunkChoice = (hunkId: number) => {
    if (manualResultDirty) return;
    const next = { ...hunkResolutions };
    delete next[hunkId];
    setHunkResolutions(next);
    setResultText(buildMergedText(segments, next));
    setEditingHunkId(null);
  };

  const acceptWholeFile = (choice: "current" | "incoming" | "both") => {
    if (!stages || manualResultDirty) return;
    setResultTouched(true);
    if (conflictHunks.length > 0) {
      const next: Record<number, HunkResolution> = {};
      for (const h of conflictHunks) {
        next[h.id] = { choice };
      }
      setHunkResolutions(next);
    }
    if (choice === "current") {
      setResultText(stages.current ?? "");
    } else if (choice === "incoming") {
      setResultText(stages.incoming ?? "");
    } else {
      setResultText(`${stages.current ?? ""}\n${stages.incoming ?? ""}`.trim());
    }
  };

  const rebuildResultFromHunks = () => {
    setManualResultDirty(false);
    setResultTouched(false);
    setHunkResolutions({});
    setEditingHunkId(null);
    setResultText(buildMergedText(segments, {}));
  };

  const handleMarkResolved = async () => {
    if (!worktreePath || !selectedFile || busyAction) return;
    setBusyAction("resolve");
    try {
      await resolveConflictFile(worktreePath, selectedFile, {
        type: "keepContent",
        content: resultText,
      });
      await loadConflicts();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteResolved = async () => {
    if (!worktreePath || !selectedFile || busyAction) return;
    setBusyAction("resolve");
    try {
      await resolveConflictFile(worktreePath, selectedFile, {
        type: "deleteFile",
      });
      await loadConflicts();
    } finally {
      setBusyAction(null);
    }
  };

  const handleContinue = async () => {
    if (!allResolved || busyAction) return;
    setBusyAction("continue");
    try {
      await continueAfterConflict();
    } finally {
      setBusyAction(null);
    }
  };

  const handleAbort = async () => {
    if (busyAction) return;
    setBusyAction("abort");
    try {
      await abortCurrentStep();
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackToWorkspace = async () => {
    if (busyAction) return;
    setBusyAction("exit");
    try {
      useJustGitStore.setState({ execution: null });
      await refreshRepo();
    } finally {
      setBusyAction(null);
    }
  };

  const allResolved = files.length === 0;
  const resolvedHunkCount = conflictHunks.filter(
    (hunk) => hunkResolutions[hunk.id] !== undefined,
  ).length;
  const resultReady =
    manualResultDirty ||
    (conflictHunks.length === 0 ? resultTouched : resolvedHunkCount === conflictHunks.length);
  const guideStep = allResolved ? "continue" : resultReady ? "resolve" : "choose";
  const guideSteps = [
    { id: "choose", label: t("conflict.guide.choose") },
    { id: "resolve", label: t("conflict.guide.resolve") },
    { id: "continue", label: t("conflict.guide.continue") },
  ] as const;
  const activeGuideIndex = guideSteps.findIndex((step) => step.id === guideStep);
  const cherryPickProgress = execution?.cherryPickProgress ?? null;
  const cherryPickDone = cherryPickProgress
    ? cherryPickProgress.filter(
        (p) => p.status === "applied" || p.status === "skipped" || p.status === "staged",
      ).length
    : 0;

  return (
    <div data-testid="conflict-resolver" className="flex flex-col h-full bg-canvas">
      {/* Clean top bar inside the floating workspace island */}
      <div className="h-[46px] px-4 border-b border-subtle bg-surface/60 flex items-center justify-between gap-3 shrink-0 select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 border ${
              allResolved
                ? "bg-lane-2/15 border-lane-2/35 text-lane-2"
                : "bg-wip/15 border-wip/35 text-wip"
            }`}
          >
            {allResolved ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-ink truncate">
                {t("conflict.title")}
              </span>
              <span className="text-[11.5px] text-ink-muted tabular-nums truncate">
                {t("conflict.progress", {
                  current: (execution?.currentIndex ?? 0) + 1,
                  total: execution?.totalSteps ?? 1,
                  count: files.length,
                })}
              </span>
            </div>
            {cherryPickProgress && cherryPickProgress.length > 0 && (
              <div
                data-testid="cherry-pick-conflict-progress"
                className="text-[11px] text-wip/90 truncate"
              >
                {t("conflict.cherryPickProgress", {
                  done: cherryPickDone,
                  total: cherryPickProgress.length,
                })}
                {execution?.cherryPickTarget
                  ? ` · ${t("conflict.cherryPickTarget", {
                      branch: execution.cherryPickTarget,
                    })}`
                  : ""}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleAbort()}
            className="h-[30px] px-3 rounded-[7px] text-[12px] font-medium bg-elevated hover:bg-elevated/80 text-ink border border-subtle hover:border-strong disabled:opacity-40 flex items-center gap-1.5 transition cursor-pointer"
          >
            {busyAction === "abort" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <XCircle className="w-3.5 h-3.5 text-ink-muted" />
            )}
            <span>{t("conflict.abortStep")}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => setRollbackConfirm(true)}
            className="h-[30px] px-3 rounded-[7px] text-[12px] font-medium bg-danger/12 hover:bg-danger/20 text-danger border border-danger/35 disabled:opacity-40 flex items-center gap-1.5 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t("conflict.rollbackPlan")}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleContinue()}
            disabled={!allResolved || busyAction !== null}
            className="h-[30px] px-3.5 rounded-[7px] text-[12px] font-semibold bg-lane-2 hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center gap-1.5 transition cursor-pointer shadow-xs"
          >
            {busyAction === "continue" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>{t("conflict.continue")}</span>
          </button>
          {allResolved && (
            <button
              type="button"
              data-testid="conflict-back-workspace"
              disabled={busyAction !== null}
              onClick={() => void handleBackToWorkspace()}
              className="h-[30px] px-3 rounded-[7px] text-[12px] font-medium bg-canvas hover:bg-elevated text-ink border border-subtle hover:border-strong flex items-center gap-1.5 transition cursor-pointer"
            >
              {busyAction === "exit" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5" />
              )}
              <span>{t("conflict.backToWorkspace")}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Left conflicted file list */}
        <ResizableRail
          id="conflictFiles"
          side="left"
          className="relative"
          label={t("conflict.resizeFiles")}
          {...filesPane}
        >
          <div className="h-full border-r border-subtle p-2.5 space-y-1.5 overflow-y-auto bg-surface/50">
            {cherryPickProgress && cherryPickProgress.length > 0 && (
              <div
                data-testid="cherry-pick-conflict-list"
                className="pb-2 mb-1 border-b border-subtle space-y-1"
              >
                <div className="text-[11px] font-medium text-ink-muted px-2 py-1">
                  {t("conflict.cherryPickList")}
                </div>
                {cherryPickProgress.map((commit) => (
                  <div
                    key={commit.hash}
                    data-testid="cherry-pick-conflict-row"
                    title={commit.subject}
                    className={`px-2 py-1.5 rounded-[7px] text-[11px] flex items-start gap-1.5 border ${
                      commit.status === "conflicted"
                        ? "bg-wip/12 text-wip border-wip/35"
                        : "border-transparent text-ink-muted"
                    }`}
                  >
                    <span className="shrink-0 font-mono text-[10px] mt-0.5">
                      {commit.hash.slice(0, 7)}
                    </span>
                    <span className="truncate flex-1 min-w-0">{commit.subject}</span>
                    <span
                      className={`shrink-0 text-[10px] ${
                        commit.status === "applied"
                          ? "text-lane-2"
                          : commit.status === "conflicted"
                            ? "text-wip"
                            : commit.status === "staged"
                              ? "text-lane-0"
                              : "text-ink-dim"
                      }`}
                    >
                      {t(`conflict.cherryPickStatus.${commit.status}`)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="text-[11.5px] font-medium text-ink-muted px-2 py-0.5 flex items-center justify-between">
              <span>{t("conflict.fileList")}</span>
              <span className="text-ink-dim tabular-nums">{files.length}</span>
            </div>

            {files.map((f) => {
              const active = selectedFile === f.path;
              return (
                <button
                  key={f.path}
                  onClick={() => setSelectedFile(f.path)}
                  className={`w-full text-left px-2.5 py-2 rounded-[7px] text-[12px] font-mono flex items-center gap-2 border transition cursor-pointer ${
                    active
                      ? "bg-[var(--sel-bg)] border-[var(--sel-border)] text-[var(--sel-fg)] font-medium"
                      : "border-transparent text-ink-muted hover:bg-elevated/70 hover:text-ink"
                  }`}
                >
                  <FileWarning className="w-3.5 h-3.5 text-wip shrink-0" />
                  <span className="truncate">{f.path}</span>
                </button>
              );
            })}
          </div>
        </ResizableRail>

        {/* Right main resolution workspace */}
        {allResolved ? (
          <div className="flex-1 min-w-0 flex items-center justify-center p-8 bg-canvas">
            <div className="linear-popover rounded-[14px] max-w-md w-full p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-lane-2/15 border border-lane-2/35 text-lane-2 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-[15px] font-semibold text-ink">{t("conflict.allResolved")}</h3>
                <p className="text-[12.5px] text-ink-muted leading-relaxed">
                  {t("conflict.allResolvedHint")}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleBackToWorkspace()}
                  className="h-[34px] px-4 rounded-[8px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[12.5px] font-medium text-ink flex items-center gap-1.5 transition cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t("conflict.backToWorkspace")}</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleContinue()}
                  className="h-[34px] px-4 rounded-[8px] bg-lane-2 hover:brightness-110 text-white text-[12.5px] font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                >
                  {busyAction === "continue" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{t("conflict.continue")}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          stages && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-canvas">
              {/* File action bar */}
              <div className="px-4 py-2.5 border-b border-subtle bg-surface/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-[12.5px] font-semibold text-ink truncate">
                    {stages.path}
                  </span>
                  {conflictHunks.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-wip/15 text-wip border border-wip/30 text-[11px] font-medium tabular-nums shrink-0">
                      {Object.keys(hunkResolutions).length}/{conflictHunks.length}
                    </span>
                  )}

                  {/* View mode segmented control */}
                  <div className="flex items-center p-0.5 rounded-[7px] bg-elevated/85 border border-subtle shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode("hunks")}
                      aria-pressed={viewMode === "hunks"}
                      className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] flex items-center gap-1 transition cursor-pointer ${
                        viewMode === "hunks"
                          ? "bg-canvas text-ink shadow-xs font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>{t("conflict.viewHunks")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("compare")}
                      aria-pressed={viewMode === "compare"}
                      className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] flex items-center gap-1 transition cursor-pointer ${
                        viewMode === "compare"
                          ? "bg-canvas text-ink shadow-xs font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      <span>{t("conflict.viewCompare")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("editor")}
                      aria-pressed={viewMode === "editor"}
                      className={`h-[24px] px-2.5 rounded-[5px] text-[11.5px] flex items-center gap-1 transition cursor-pointer ${
                        viewMode === "editor"
                          ? "bg-canvas text-ink shadow-xs font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>{t("conflict.viewEditor")}</span>
                    </button>
                  </div>

                  {viewMode === "compare" && (
                    <label className="flex items-center gap-1.5 text-[11.5px] text-ink-muted cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showBase}
                        onChange={(e) => setShowBase(e.target.checked)}
                        className="accent-accent cursor-pointer"
                      />
                      <span>{t("conflict.showBase")}</span>
                    </label>
                  )}
                </div>

                {/* Whole-file quick actions + Mark as Resolved */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={manualResultDirty}
                    onClick={() => acceptWholeFile("current")}
                    className="h-[28px] px-2.5 rounded-[6px] bg-lane-0/12 hover:bg-lane-0/22 border border-lane-0/35 text-lane-0 text-[11.5px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {t("conflict.acceptCurrent")}
                  </button>
                  <button
                    type="button"
                    disabled={manualResultDirty}
                    onClick={() => acceptWholeFile("incoming")}
                    className="h-[28px] px-2.5 rounded-[6px] bg-lane-1/12 hover:bg-lane-1/22 border border-lane-1/35 text-lane-1 text-[11.5px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {t("conflict.acceptIncoming")}
                  </button>
                  <button
                    type="button"
                    disabled={manualResultDirty}
                    onClick={() => acceptWholeFile("both")}
                    className="h-[28px] px-2.5 rounded-[6px] bg-elevated hover:bg-elevated/80 border border-subtle hover:border-strong text-ink text-[11.5px] font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {t("conflict.acceptBoth")}
                  </button>
                  {stages.isDeleteConflict && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDeleteResolved()}
                      className="h-[28px] px-2.5 rounded-[6px] bg-danger/15 hover:bg-danger/25 border border-danger/40 text-danger text-[11.5px] font-medium transition cursor-pointer"
                    >
                      {t("conflict.deleteResolved")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleMarkResolved()}
                    className="h-[28px] px-3 rounded-[6px] bg-lane-2 hover:brightness-110 disabled:opacity-50 text-white font-semibold text-[12px] flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                  >
                    {busyAction === "resolve" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>{t("conflict.markResolved")}</span>
                  </button>
                </div>
              </div>

              {!allResolved && (
                <div
                  data-testid="conflict-guide"
                  data-step={guideStep}
                  role="note"
                  aria-label={t("conflict.guide.label")}
                  className="px-4 py-2 border-b border-subtle bg-elevated/25 shrink-0"
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {guideSteps.map((step, index) => {
                      const active = step.id === guideStep;
                      const done = index < activeGuideIndex;
                      return (
                        <div key={step.id} className="flex items-center gap-1.5">
                          {index > 0 && (
                            <span className="text-[10px] text-ink-dim" aria-hidden="true">
                              →
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] ${
                              active
                                ? "text-accent font-semibold"
                                : done
                                  ? "text-lane-2"
                                  : "text-ink-dim"
                            }`}
                          >
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center text-[9.5px] tabular-nums ${
                                active
                                  ? "border-accent/60 bg-accent/15 text-accent"
                                  : done
                                    ? "border-lane-2/40 bg-lane-2/10 text-lane-2"
                                    : "border-subtle text-ink-dim"
                              }`}
                            >
                              {done ? <Check className="w-2.5 h-2.5" /> : index + 1}
                            </span>
                            {step.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-ink-muted leading-relaxed">
                    {t(`conflict.guide.${guideStep}Hint`)}
                  </p>
                </div>
              )}

              {manualResultDirty && (
                <div
                  data-testid="manual-result-banner"
                  className="mx-4 mt-2 px-3 py-2 rounded-[8px] border border-wip/35 bg-wip/10 text-wip text-[11.5px] flex flex-wrap items-center gap-2 shrink-0"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-[180px] leading-relaxed">
                    {t("conflict.manualResultBanner")}
                  </span>
                  <button
                    type="button"
                    onClick={rebuildResultFromHunks}
                    className="h-6 px-2 rounded-[6px] border border-wip/40 bg-canvas hover:bg-elevated text-[11px] font-medium text-ink cursor-pointer shrink-0"
                  >
                    {t("conflict.useHunksInstead")}
                  </button>
                </div>
              )}

              {/* View 1: Focused per-hunk conflict resolver (default) */}
              {viewMode === "hunks" && (
                <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                  {conflictHunks.length === 0 ? (
                    /* Fallback when file has no inline conflict markers (e.g. delete/modify or synthetic test stages) */
                    <div className="grid grid-cols-2 gap-3 h-full min-h-[280px]">
                      <div className="border border-lane-0/35 rounded-[10px] bg-surface/60 flex flex-col overflow-hidden">
                        <div className="px-3 py-2 text-[12px] font-medium bg-lane-0/10 text-lane-0 border-b border-subtle flex items-center justify-between">
                          <span>{t("conflict.current")}</span>
                        </div>
                        <StageBlock
                          text={stages.current}
                          fallback={t("conflict.currentMissing")}
                          language={language}
                          className="p-3 text-[12px] leading-[19px] font-mono text-ink overflow-auto flex-1"
                        />
                      </div>
                      <div className="border border-lane-1/35 rounded-[10px] bg-surface/60 flex flex-col overflow-hidden">
                        <div className="px-3 py-2 text-[12px] font-medium bg-lane-1/10 text-lane-1 border-b border-subtle flex items-center justify-between">
                          <span>{t("conflict.incoming")}</span>
                        </div>
                        <StageBlock
                          text={stages.incoming}
                          fallback={t("conflict.incomingMissing")}
                          language={language}
                          className="p-3 text-[12px] leading-[19px] font-mono text-ink overflow-auto flex-1"
                        />
                      </div>
                    </div>
                  ) : (
                    segments.map((seg, idx) => {
                      if (seg.kind === "context") {
                        const expanded = !!expandedContexts[idx];
                        const total = seg.lines.length;
                        const isFirst = idx === 0;
                        const isLast = idx === segments.length - 1;
                        const needsFold = !expanded && total > CONTEXT_KEEP * 2 + 2;

                        if (!needsFold) {
                          return (
                            <div
                              key={`ctx-${idx}`}
                              className="rounded-[8px] bg-surface/40 border border-subtle/60 overflow-hidden"
                            >
                              <CodeLines lines={seg.lines} language={language} />
                            </div>
                          );
                        }

                        const headLines = isFirst ? [] : seg.lines.slice(0, CONTEXT_KEEP);
                        const tailLines = isLast ? [] : seg.lines.slice(-CONTEXT_KEEP);
                        const hiddenCount = total - headLines.length - tailLines.length;

                        return (
                          <div key={`ctx-${idx}`} className="space-y-1.5">
                            {headLines.length > 0 && (
                              <div className="rounded-[8px] bg-surface/40 border border-subtle/60 overflow-hidden">
                                <CodeLines lines={headLines} language={language} />
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedContexts((prev) => ({
                                  ...prev,
                                  [idx]: true,
                                }))
                              }
                              className="w-full py-1.5 px-3 rounded-[7px] bg-elevated/50 hover:bg-elevated border border-dashed border-subtle text-[11.5px] text-ink-muted hover:text-ink transition cursor-pointer"
                            >
                              {t("conflict.expandLines", { count: hiddenCount })}
                            </button>
                            {tailLines.length > 0 && (
                              <div className="rounded-[8px] bg-surface/40 border border-subtle/60 overflow-hidden">
                                <CodeLines lines={tailLines} language={language} />
                              </div>
                            )}
                          </div>
                        );
                      }

                      const hunk = seg.hunk;
                      const res = hunkResolutions[hunk.id];
                      const isEditing = editingHunkId === hunk.id;
                      const resolvedLines = res ? resolveHunkLines(hunk, res) : null;

                      return (
                        <div
                          key={`hunk-${hunk.id}`}
                          data-testid="conflict-hunk-card"
                          className={`rounded-[10px] border overflow-hidden transition ${
                            res
                              ? "border-lane-2/45 bg-lane-2/5"
                              : "border-wip/45 bg-surface/70 shadow-xs"
                          }`}
                        >
                          {/* Hunk header */}
                          <div
                            className={`px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${
                              res ? "bg-lane-2/10 border-lane-2/25" : "bg-wip/10 border-wip/25"
                            }`}
                          >
                            <div className="flex items-center gap-2 text-[12px] font-semibold">
                              <span className={res ? "text-lane-2" : "text-wip"}>
                                {t("conflict.hunkLabel", {
                                  index: hunk.id,
                                  total: conflictHunks.length,
                                })}
                              </span>
                              {res && (
                                <span className="px-2 py-0.5 rounded-full bg-lane-2/15 text-lane-2 text-[10.5px] font-medium">
                                  {t("conflict.hunkResolved")}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={manualResultDirty}
                                onClick={() => applyHunkChoice(hunk, "current")}
                                className={`h-[26px] px-2.5 rounded-[6px] text-[11.5px] font-medium border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  res?.choice === "current"
                                    ? "bg-lane-0 text-white border-transparent"
                                    : "bg-canvas hover:bg-lane-0/15 text-lane-0 border-lane-0/35"
                                }`}
                              >
                                {t("conflict.acceptCurrent")}
                              </button>
                              <button
                                type="button"
                                disabled={manualResultDirty}
                                onClick={() => applyHunkChoice(hunk, "incoming")}
                                className={`h-[26px] px-2.5 rounded-[6px] text-[11.5px] font-medium border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  res?.choice === "incoming"
                                    ? "bg-lane-1 text-white border-transparent"
                                    : "bg-canvas hover:bg-lane-1/15 text-lane-1 border-lane-1/35"
                                }`}
                              >
                                {t("conflict.acceptIncoming")}
                              </button>
                              <button
                                type="button"
                                disabled={manualResultDirty}
                                onClick={() => applyHunkChoice(hunk, "both")}
                                className={`h-[26px] px-2.5 rounded-[6px] text-[11.5px] font-medium border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  res?.choice === "both"
                                    ? "bg-accent text-white border-transparent"
                                    : "bg-canvas hover:bg-elevated text-ink border-subtle"
                                }`}
                              >
                                {t("conflict.acceptBoth")}
                              </button>
                              <button
                                type="button"
                                disabled={manualResultDirty}
                                onClick={() => {
                                  const seed = (
                                    resolvedLines ?? [...hunk.currentLines, ...hunk.incomingLines]
                                  ).join("\n");
                                  setEditingHunkId(hunk.id);
                                  applyHunkChoice(hunk, "custom", seed);
                                }}
                                className="h-[26px] px-2.5 rounded-[6px] text-[11.5px] font-medium bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-subtle transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {t("conflict.hunkEdit")}
                              </button>
                              {res && (
                                <button
                                  type="button"
                                  disabled={manualResultDirty}
                                  onClick={() => resetHunkChoice(hunk.id)}
                                  className="h-[26px] px-2 rounded-[6px] text-[11px] text-ink-muted hover:text-ink hover:bg-canvas transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  {t("conflict.hunkReset")}
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Hunk body: either custom editor, resolved preview, or side-by-side Current vs Incoming */}
                          {isEditing ? (
                            <textarea
                              value={res?.customText ?? ""}
                              onChange={(e) => applyHunkChoice(hunk, "custom", e.target.value)}
                              rows={Math.max(4, (res?.customText ?? "").split("\n").length + 1)}
                              className="w-full bg-canvas p-3 font-mono text-[12px] leading-[19px] text-ink outline-none resize-y"
                            />
                          ) : resolvedLines ? (
                            <div className="bg-canvas/90">
                              <CodeLines lines={resolvedLines} language={language} />
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-subtle">
                              <div className="bg-lane-0/5 min-w-0">
                                <div className="px-3 py-1 text-[11px] font-medium text-lane-0 border-b border-subtle/60 bg-lane-0/8 truncate">
                                  Current · {hunk.currentLabel}
                                </div>
                                <CodeLines lines={hunk.currentLines} language={language} />
                              </div>
                              <div className="bg-lane-1/5 min-w-0">
                                <div className="px-3 py-1 text-[11px] font-medium text-lane-1 border-b border-subtle/60 bg-lane-1/8 truncate">
                                  Incoming · {hunk.incomingLabel}
                                </div>
                                <CodeLines lines={hunk.incomingLines} language={language} />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* View 2: Full-file 2-way (or optional 3-way with Base) comparison */}
              {viewMode === "compare" && (
                <div
                  className={`flex-1 min-h-0 p-3 grid gap-3 overflow-hidden ${
                    showBase ? "grid-cols-3" : "grid-cols-2"
                  }`}
                >
                  {showBase && (
                    <div className="min-w-0 border border-subtle rounded-[10px] bg-surface/60 flex flex-col overflow-hidden">
                      <div className="px-3 py-2 text-[12px] font-medium bg-elevated/80 text-ink-muted border-b border-subtle">
                        {t("conflict.base")}
                      </div>
                      <StageBlock
                        text={stages.base}
                        fallback={t("conflict.baseMissing")}
                        language={language}
                        className="p-3 text-[12px] leading-[19px] font-mono text-ink-muted overflow-auto flex-1"
                      />
                    </div>
                  )}
                  <div className="min-w-0 border border-lane-0/35 rounded-[10px] bg-surface/60 flex flex-col overflow-hidden">
                    <div className="px-3 py-2 text-[12px] font-medium bg-lane-0/10 text-lane-0 border-b border-subtle">
                      {t("conflict.current")}
                    </div>
                    <StageBlock
                      text={stages.current}
                      fallback={t("conflict.currentMissing")}
                      language={language}
                      className="p-3 text-[12px] leading-[19px] font-mono text-ink overflow-auto flex-1"
                    />
                  </div>
                  <div className="min-w-0 border border-lane-1/35 rounded-[10px] bg-surface/60 flex flex-col overflow-hidden">
                    <div className="px-3 py-2 text-[12px] font-medium bg-lane-1/10 text-lane-1 border-b border-subtle">
                      {t("conflict.incoming")}
                    </div>
                    <StageBlock
                      text={stages.incoming}
                      fallback={t("conflict.incomingMissing")}
                      language={language}
                      className="p-3 text-[12px] leading-[19px] font-mono text-ink overflow-auto flex-1"
                    />
                  </div>
                </div>
              )}

              {/* View 3: Full-width raw result editor */}
              {viewMode === "editor" && (
                <div className="flex-1 min-h-0 p-3 flex flex-col">
                  <div className="flex-1 min-h-0 flex flex-col border border-subtle rounded-[10px] bg-canvas overflow-hidden">
                    <div className="px-3 py-2 bg-surface/60 border-b border-subtle text-[12px] font-medium text-ink-muted">
                      {t("conflict.result")}
                    </div>
                    <textarea
                      value={resultText}
                      onChange={(e) => {
                        setResultText(e.target.value);
                        setManualResultDirty(true);
                        setResultTouched(true);
                      }}
                      className="flex-1 w-full bg-canvas p-3 font-mono text-[12px] leading-[19px] text-ink outline-none resize-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )
        )}
      </div>

      {rollbackConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="linear-popover rounded-[12px] max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-danger">{t("conflict.rollbackTitle")}</h3>
            <p className="text-xs text-ink-muted leading-relaxed">{t("conflict.rollbackBody")}</p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setRollbackConfirm(false)}
                className="px-3.5 h-8 rounded-[7px] text-xs bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-subtle cursor-pointer transition"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => {
                  setRollbackConfirm(false);
                  void rollbackWholePlan();
                }}
                className="px-3.5 h-8 rounded-[7px] text-xs bg-danger hover:brightness-110 text-white font-semibold cursor-pointer transition"
              >
                {t("conflict.confirmRollback")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
