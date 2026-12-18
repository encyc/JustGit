import { Fragment, useMemo, useRef, useState } from "react";
import { usePrStore } from "../../store/usePrStore";
import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { splitPrDiff } from "../../utils/prDiff";
import { parseUnifiedDiff } from "../../utils/diff";
import { languageForPath } from "../../utils/highlight";
import { DiffContent } from "../DiffContent";
import { DiffOverviewBar } from "../DiffOverviewBar";
import { ResizableRail, usePaneWidth } from "../ResizableRail";
import { useDiffOverview } from "../useDiffOverview";
import { InlineCommentBox, PrThreadBlock } from "./PrCommentBox";
import type { DiffLine } from "../../utils/diff";

export function PrFilesPane({
  worktreePath,
}: {
  worktreePath: string;
}) {
  const { t } = useI18n();
  const detail = usePrStore((s) => s.detail);
  const diffText = usePrStore((s) => s.diffText);
  const canInlineComments = usePrStore(
    (s) => s.repoInfo?.capabilities?.inlineComments ?? true
  );
  const viewMode = useJustGitStore((s) => s.settings.global.diffViewMode);
  const filesPane = usePaneWidth("prFiles");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [openTarget, setOpenTarget] = useState<string | null>(null);

  const patches = useMemo(() => splitPrDiff(diffText ?? ""), [diffText]);
  const files = detail?.files ?? [];
  const currentPath =
    selectedPath && files.some((file) => file.path === selectedPath)
      ? selectedPath
      : files[0]?.path ?? null;
  const patch = currentPath ? patches.get(currentPath) ?? "" : "";
  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const {
    metrics,
    bands,
    visibleLines,
    updateScrollMetrics,
    jumpToRatio,
  } = useDiffOverview(scrollRef, contentRef, [patch, currentPath, viewMode]);
  const showOverview = Boolean(currentPath) && !parsed.isBinary && parsed.hunks.length > 0;

  const outdatedThreads = (detail?.threads ?? []).filter(
    (thread) => thread.line == null
  );

  const commentTarget = (line: DiffLine) => {
    if (!canInlineComments || !detail || !currentPath) return null;
    if (line.type !== "add" && line.type !== "del") return null;
    const side: "RIGHT" | "LEFT" = line.type === "add" ? "RIGHT" : "LEFT";
    const lineNo = line.type === "add" ? line.newLine : line.oldLine;
    if (lineNo == null) return null;
    return { side, lineNo, key: `${currentPath}:${side}:${lineNo}` };
  };

  const renderAfterLine = (line: DiffLine) => {
    const target = commentTarget(line);
    if (!target || !detail) return null;
    const threads = detail.threads.filter(
      (thread) =>
        thread.path === currentPath &&
        thread.side === target.side &&
        thread.line === target.lineNo
    );
    if (threads.length === 0 && openTarget !== target.key) return null;
    return (
      <Fragment key={target.key}>
        {threads.map((thread) => (
          <PrThreadBlock
            key={thread.id}
            thread={thread}
            worktreePath={worktreePath}
            prNumber={detail.number}
          />
        ))}
        {openTarget === target.key && (
          <InlineCommentBox
            worktreePath={worktreePath}
            prNumber={detail.number}
            commitId={detail.headRefOid}
            path={currentPath!}
            line={target.lineNo}
            side={target.side}
            onDone={() => setOpenTarget(null)}
          />
        )}
      </Fragment>
    );
  };

  // The composer trigger lives in the row's left gutter and only shows on
  // hover, so the diff keeps one row per code line.
  const renderLineAction = (line: DiffLine) => {
    const target = commentTarget(line);
    if (!target || openTarget === target.key) return null;
    return (
      <button
        type="button"
        data-testid="pr-add-comment"
        aria-label={t(
          target.side === "RIGHT"
            ? "github.comment.addRight"
            : "github.comment.addLeft",
          { line: target.lineNo }
        )}
        onClick={() => setOpenTarget(target.key)}
        className="h-[15px] w-[15px] rounded-[3px] flex items-center justify-center text-[11px] leading-none text-ink-dim hover:text-ink hover:bg-accent/25 transition-colors cursor-pointer"
      >
        +
      </button>
    );
  };

  return (
    <div data-testid="pr-files-pane" className="flex-1 min-h-0 flex">
      <ResizableRail
        id="prFiles"
        side="left"
        className="relative"
        label={t("github.filesResize")}
        {...filesPane}
      >
        <ul className="h-full border-r border-subtle overflow-auto p-1.5 space-y-0.5">
          {files.map((file) => {
            const active = file.path === currentPath;
            return (
              <li key={file.path}>
                <button
                  type="button"
                  data-testid="pr-file-item"
                  aria-pressed={active}
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full flex items-center justify-between gap-1 rounded-[2px] px-1.5 py-1 text-[11px] text-left transition cursor-pointer ${
                    active
                      ? "bg-surface text-ink"
                      : "text-ink-muted hover:text-ink hover:bg-surface/60"
                  }`}
                >
                  <span className="truncate font-mono">{file.path}</span>
                  <span className="shrink-0 text-[10px] text-ink-dim font-mono">
                    +{file.additions} -{file.deletions}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </ResizableRail>
      <div className="flex-1 min-w-0 min-h-0 flex">
        <div
          ref={scrollRef}
          onScroll={updateScrollMetrics}
          className="flex-1 min-w-0 min-h-0 overflow-auto"
        >
        {canInlineComments && outdatedThreads.length > 0 && detail && (
          <div data-testid="pr-outdated-threads" className="pt-1">
            <div className="px-3 text-[10px] uppercase tracking-[0.04em] text-ink-dim">
              {t("github.outdatedThreads")}
            </div>
            {outdatedThreads.map((thread) => (
              <PrThreadBlock
                key={thread.id}
                thread={thread}
                worktreePath={worktreePath}
                prNumber={detail.number}
              />
            ))}
          </div>
        )}
        {currentPath ? (
          !parsed.isBinary && parsed.hunks.length > 0 ? (
            <DiffContent
              parsed={parsed}
              viewMode={viewMode}
              renderAfterLine={renderAfterLine}
              renderLineAction={renderLineAction}
              contentRef={contentRef}
              language={languageForPath(currentPath)}
            />
          ) : (
            <p className="p-3 text-xs text-ink-dim">{t("github.fileNoDiff")}</p>
          )
        ) : null}
        </div>
        {showOverview && (
          <DiffOverviewBar
            markers={bands}
            scrollTop={metrics.scrollTop}
            clientHeight={metrics.clientHeight}
            scrollHeight={metrics.scrollHeight}
            visibleLines={visibleLines}
            onJumpRatio={jumpToRatio}
            title={t("diff.overviewTitle")}
          />
        )}
      </div>
    </div>
  );
}
