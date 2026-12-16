import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import {
  getConflicts,
  getConflictStages,
  resolveConflictFile,
} from "../api/tauri";
import type { ConflictFileSummary, ConflictStages } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { SidebarToggle } from "./SidebarToggle";
import { ResizableRail, usePaneWidth } from "./ResizableRail";
import { highlightToHtml, languageForPath } from "../utils/highlight";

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

export function ConflictResolver() {
  const {
    execution,
    activeWorktreePath,
    sidebarOpen,
    continueAfterConflict,
    abortCurrentStep,
    rollbackWholePlan,
  } = useJustGitStore();
  const { t } = useI18n();
  const filesPane = usePaneWidth("conflictFiles");
  const basePane = usePaneWidth("conflictBase");
  const currentPane = usePaneWidth("conflictCurrent");

  const worktreePath = execution?.activeWorktree ?? activeWorktreePath ?? "";
  const [files, setFiles] = useState<ConflictFileSummary[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [stages, setStages] = useState<ConflictStages | null>(null);
  const language = languageForPath(stages?.path ?? null);
  const [resultText, setResultText] = useState("");
  const [rollbackConfirm, setRollbackConfirm] = useState(false);

  const loadConflicts = async () => {
    if (!worktreePath) return;
    const list = await getConflicts(worktreePath);
    setFiles(list);
    setSelectedFile((prev) =>
      prev && list.some((f) => f.path === prev) ? prev : (list[0]?.path ?? null)
    );
  };

  // A cherry-pick sequence can stop again on a later commit within the same
  // journal step: the conflicted files and their stages change without the
  // index moving, so the stop itself is part of the reload key.
  const conflictedKey = (execution?.conflictedFiles ?? []).join("|");
  const conflictedCommit =
    execution?.cherryPickProgress?.find((p) => p.status === "conflicted")
      ?.hash ?? "";
  const conflictStamp = `${execution?.currentIndex ?? 0}:${conflictedKey}:${conflictedCommit}`;
  useEffect(() => {
    void loadConflicts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worktreePath, execution?.sessionId, conflictStamp]);

  useEffect(() => {
    if (!worktreePath || !selectedFile) {
      setStages(null);
      setResultText("");
      return;
    }
    void getConflictStages(worktreePath, selectedFile).then((st) => {
      setStages(st);
      setResultText(st.working ?? st.current ?? st.incoming ?? "");
    });
  }, [worktreePath, selectedFile, conflictStamp]);

  const handleMarkResolved = async () => {
    if (!worktreePath || !selectedFile) return;
    await resolveConflictFile(worktreePath, selectedFile, {
      type: "keepContent",
      content: resultText,
    });
    await loadConflicts();
  };

  const handleDeleteResolved = async () => {
    if (!worktreePath || !selectedFile) return;
    await resolveConflictFile(worktreePath, selectedFile, { type: "deleteFile" });
    await loadConflicts();
  };

  const allResolved = files.length === 0;
  const cherryPickProgress = execution?.cherryPickProgress ?? null;
  const cherryPickDone = cherryPickProgress
    ? cherryPickProgress.filter(
        (p) => p.status === "applied" || p.status === "skipped" || p.status === "staged"
      ).length
    : 0;

  return (
    <div className="flex flex-col h-full bg-canvas">
      {/* With the sidebar collapsed this bar is the window's first row: it
          clears the traffic lights and keeps the sidebar toggle and project
          switcher within reach. */}
      <div
        data-tauri-drag-region="deep"
        className={`pr-4 py-2.5 border-b border-wip/40 bg-wip/10 flex items-center justify-between gap-2 ${
          sidebarOpen ? "pl-4" : "pl-(--titlebar-inset)"
        }`}
      >
        <div className="flex items-center gap-2 text-xs text-wip min-w-0">
          <div className="flex items-center gap-0.5 shrink-0">
            <SidebarToggle />
            {!sidebarOpen && <ProjectSwitcher />}
          </div>
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="font-semibold">{t("conflict.title")}</span>
          <span className="text-wip/80">
            {t("conflict.progress", {
              current: (execution?.currentIndex ?? 0) + 1,
              total: execution?.totalSteps ?? 1,
              count: files.length,
            })}
          </span>
          {cherryPickProgress && cherryPickProgress.length > 0 && (
            <span
              data-testid="cherry-pick-conflict-progress"
              className="text-wip/80 truncate"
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
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void abortCurrentStep()}
            className="px-2.5 py-1 rounded-md text-xs bg-elevated hover:bg-subtle text-ink border border-subtle flex items-center gap-1 cursor-pointer"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>{t("conflict.abortStep")}</span>
          </button>
          <button
            onClick={() => setRollbackConfirm(true)}
            className="px-2.5 py-1 rounded-md text-xs bg-danger/15 hover:bg-danger/25 text-danger border border-danger/40 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t("conflict.rollbackPlan")}</span>
          </button>
          <button
            onClick={() => void continueAfterConflict()}
            disabled={!allResolved}
            className="px-3 py-1 rounded-md text-xs bg-lane-2 hover:bg-emerald-300 disabled:opacity-40 text-canvas font-semibold flex items-center gap-1 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{t("conflict.continue")}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        <ResizableRail
          id="conflictFiles"
          side="left"
          className="relative"
          label={t("conflict.resizeFiles")}
          {...filesPane}
        >
          <div className="h-full border-r border-subtle p-2 space-y-1 overflow-y-auto bg-surface">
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
                    className={`px-2 py-1 rounded-md text-[11px] flex items-start gap-1.5 ${
                      commit.status === "conflicted"
                        ? "bg-wip/15 text-wip border border-wip/40"
                        : "text-ink-muted"
                    }`}
                  >
                    <span className="shrink-0 font-mono text-[10px] mt-0.5">
                      {commit.hash.slice(0, 7)}
                    </span>
                    <span className="truncate flex-1 min-w-0">
                      {commit.subject}
                    </span>
                    <span
                      className={`shrink-0 text-[10px] ${
                        commit.status === "applied"
                          ? "text-lane-2"
                          : commit.status === "conflicted"
                            ? "text-wip"
                            : commit.status === "skipped"
                              ? "text-ink-dim"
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
            <div className="text-[11px] font-medium text-ink-muted px-2 py-1">
              {t("conflict.fileList")}
            </div>
            {files.length === 0 && (
              <div className="text-xs text-lane-2 p-2 leading-relaxed">
                {t("conflict.allResolved")}
              </div>
            )}
            {files.map((f) => (
              <button
                key={f.path}
                onClick={() => setSelectedFile(f.path)}
                className={`w-full text-left px-2 py-1.5 rounded-md text-xs font-mono truncate cursor-pointer ${
                  selectedFile === f.path
                    ? "bg-wip/15 text-wip border border-wip/40"
                    : "text-ink-muted hover:bg-elevated hover:text-ink"
                }`}
              >
                {f.path}
              </button>
            ))}
          </div>
        </ResizableRail>

        {stages && (
          <div className="flex-1 flex flex-col min-w-0 p-3 gap-3 overflow-hidden">
            {/* Base and Current keep a share of the row; Incoming takes what is left. */}
            <div className="flex gap-2 h-1/2 min-h-0">
              <ResizableRail
                id="conflictBase"
                side="left"
                className="relative"
                reserved={currentPane.width}
                label={t("conflict.resizeBase")}
                {...basePane}
              >
                <div className="flex-1 min-h-0 border border-subtle rounded-md bg-surface flex flex-col overflow-hidden">
                  <div className="px-2 py-1 text-[11px] font-medium bg-elevated text-ink-muted border-b border-subtle">
                    {t("conflict.base")}
                  </div>
                  <StageBlock
                    text={stages.base}
                    fallback={t("conflict.baseMissing")}
                    language={language}
                    className="p-2 text-xs font-mono text-ink-muted overflow-auto flex-1"
                  />
                </div>
              </ResizableRail>
              <ResizableRail
                id="conflictCurrent"
                side="left"
                className="relative"
                reserved={basePane.width}
                label={t("conflict.resizeCurrent")}
                {...currentPane}
              >
                <div className="flex-1 min-h-0 border border-lane-0/40 rounded-md bg-surface flex flex-col overflow-hidden">
                  <div className="px-2 py-1 text-[11px] font-medium bg-lane-0/10 text-lane-0 border-b border-subtle flex justify-between">
                    <span>{t("conflict.current")}</span>
                    <button
                      onClick={() => setResultText(stages.current ?? "")}
                      className="underline hover:text-ink cursor-pointer"
                    >
                      {t("conflict.acceptCurrent")}
                    </button>
                  </div>
                  <StageBlock
                    text={stages.current}
                    fallback={t("conflict.currentMissing")}
                    language={language}
                    className="p-2 text-xs font-mono text-ink overflow-auto flex-1"
                  />
                </div>
              </ResizableRail>
              <div className="flex-1 min-w-0 border border-lane-1/40 rounded-md bg-surface flex flex-col overflow-hidden">
                <div className="px-2 py-1 text-[11px] font-medium bg-lane-1/10 text-lane-1 border-b border-subtle flex justify-between">
                  <span>{t("conflict.incoming")}</span>
                  <button
                    onClick={() => setResultText(stages.incoming ?? "")}
                    className="underline hover:text-ink cursor-pointer"
                  >
                    {t("conflict.acceptIncoming")}
                  </button>
                </div>
                <StageBlock
                  text={stages.incoming}
                  fallback={t("conflict.incomingMissing")}
                  language={language}
                  className="p-2 text-xs font-mono text-ink overflow-auto flex-1"
                />
              </div>
            </div>

            <div className="flex-1 flex flex-col border border-lane-2/40 rounded-md bg-surface overflow-hidden">
              <div className="px-3 py-1.5 bg-elevated border-b border-subtle flex items-center justify-between text-xs">
                <span className="font-semibold text-lane-2">
                  {t("conflict.result")}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setResultText(
                        `${stages.current ?? ""}\n${stages.incoming ?? ""}`.trim()
                      )
                    }
                    className="px-2 py-0.5 rounded bg-surface hover:bg-subtle border border-subtle text-ink text-[11px] cursor-pointer"
                  >
                    {t("conflict.acceptBoth")}
                  </button>
                  {stages.isDeleteConflict && (
                    <button
                      onClick={() => void handleDeleteResolved()}
                      className="px-2 py-0.5 rounded bg-danger/15 hover:bg-danger/25 border border-danger/40 text-danger text-[11px] cursor-pointer"
                    >
                      {t("conflict.deleteResolved")}
                    </button>
                  )}
                  <button
                    onClick={() => void handleMarkResolved()}
                    className="px-2.5 py-0.5 rounded bg-lane-2 hover:bg-emerald-300 text-canvas font-medium text-[11px] cursor-pointer"
                  >
                    {t("conflict.markResolved")}
                  </button>
                </div>
              </div>
              <textarea
                value={resultText}
                onChange={(e) => setResultText(e.target.value)}
                className="flex-1 w-full bg-canvas p-3 font-mono text-xs text-ink outline-none resize-none"
              />
            </div>
          </div>
        )}
      </div>

      {rollbackConfirm && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold text-danger">
              {t("conflict.rollbackTitle")}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              {t("conflict.rollbackBody")}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRollbackConfirm(false)}
                className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-subtle text-ink-muted border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => {
                  setRollbackConfirm(false);
                  void rollbackWholePlan();
                }}
                className="px-3 py-1.5 rounded-md text-xs bg-danger hover:bg-red-400 text-canvas font-semibold cursor-pointer"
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
