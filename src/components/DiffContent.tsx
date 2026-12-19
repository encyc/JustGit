import { Fragment, useMemo, type ReactNode, type Ref } from "react";
import { isChangeLine, sideBySideRows, type DiffLine, type ParsedDiff } from "../utils/diff";
import { useI18n } from "../i18n/useI18n";
import { highlightLine } from "../utils/highlight";

export interface DiffContentProps {
  parsed: ParsedDiff;
  viewMode: "inline" | "split";
  contentRef?: Ref<HTMLDivElement>;
  renderAfterLine?: (line: DiffLine, side: "left" | "right") => ReactNode;
  /** Optional per-line action rendered in the row's left gutter, revealed on hover. */
  renderLineAction?: (line: DiffLine, side: "left" | "right") => ReactNode;
  /** Optional line attribution (author/commit) rendered in a dedicated left gutter. */
  renderBlame?: (line: DiffLine | null) => ReactNode;
  /** Optional action bar rendered immediately above each contiguous change block. */
  renderChangeActions?: (changeIndex: number) => ReactNode;
  /** highlight.js language of the file, or null to render plain text. */
  language?: string | null;
}

/** A diff row is one line on its own, so it is tokenized on its own: a block
 *  comment's continuation line gets no comment colour, which is the usual
 *  trade-off in diff views and keeps the hunk reconstruction simple. */
function useLineHighlights(parsed: ParsedDiff, language: string | null | undefined) {
  return useMemo(() => {
    if (!language) return null;
    const cache = new Map<string, string>();
    for (const hunk of parsed.hunks) {
      for (const line of hunk.lines) {
        if (line.type === "meta" || cache.has(line.content)) continue;
        cache.set(line.content, highlightLine(line.content, language));
      }
    }
    return cache;
  }, [parsed, language]);
}

function codeProps(text: string, html: string | undefined) {
  return html !== undefined
    ? { dangerouslySetInnerHTML: { __html: html || " " } }
    : { children: text || " " };
}

function lineClass(type: DiffLine["type"]): string {
  if (type === "add") return "diff-line-add";
  if (type === "del") return "diff-line-del";
  if (type === "meta") return "diff-line-meta";
  return "text-ink";
}

function marker(type: DiffLine["type"]): string {
  if (type === "add") return "+";
  if (type === "del") return "-";
  if (type === "meta") return "\\";
  return " ";
}

// Rows carry their new-file line for the scroll sync with the file preview
// (`data-source-line`); a hunk header sits half a line above its first line.

export function DiffContent({
  parsed,
  viewMode,
  contentRef,
  renderAfterLine,
  renderChangeActions,
  renderLineAction,
  renderBlame,
  language = null,
}: DiffContentProps) {
  const { t } = useI18n();
  const highlights = useLineHighlights(parsed, language);

  if (viewMode === "inline") {
    let changeBlockIdx = 0;
    return (
      <div
        ref={contentRef}
        data-testid="diff-overview-content"
        className="font-mono text-[12px] leading-[20px] tabular-nums"
      >
        {parsed.hunks.map((hunk, hi) => {
          let inChange = false;
          return (
            <div key={hi}>
              <div
                data-source-line={hunk.newStart - 0.5}
                className="diff-line-hunk px-3 py-1 border-y border-subtle/60 whitespace-pre text-[11px]"
              >
                {hunk.header}
              </div>
              {hunk.lines.map((line, li) => {
                let hunkMarker: number | undefined;
                if (isChangeLine(line)) {
                  if (!inChange) {
                    hunkMarker = changeBlockIdx;
                    changeBlockIdx += 1;
                    inChange = true;
                  }
                } else if (line.type === "context") {
                  inChange = false;
                }
                return (
                  <Fragment key={li}>
                    {hunkMarker !== undefined && renderChangeActions?.(hunkMarker)}
                    <div
                      data-testid="diff-line"
                      data-diff-hunk={hunkMarker}
                      data-kind={line.type === "add" || line.type === "del" ? line.type : undefined}
                      data-line={line.newLine ?? undefined}
                      data-source-line={line.newLine ?? undefined}
                      className={`group flex items-start ${lineClass(line.type)}`}
                    >
                      {renderLineAction && (
                        <span className="w-[16px] h-[20px] shrink-0 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          {renderLineAction(line, "right")}
                        </span>
                      )}
                      {renderBlame && (
                        <span className="w-[138px] shrink-0 self-stretch pr-2 flex items-center min-w-0 select-none">
                          {renderBlame(line)}
                        </span>
                      )}
                      <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                        {line.oldLine ?? ""}
                      </span>
                      <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                        {line.newLine ?? ""}
                      </span>
                      <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
                        {marker(line.type)}
                      </span>
                      {line.type === "meta" ? (
                        <span className="flex-1 whitespace-pre-wrap break-all pr-4">
                          {line.content.includes("No newline") ? t("diff.noNewline") : line.content}
                        </span>
                      ) : (
                        <span
                          className="flex-1 whitespace-pre-wrap break-all pr-4"
                          {...codeProps(line.content, highlights?.get(line.content))}
                        />
                      )}
                    </div>
                    {renderAfterLine?.(line, "right")}
                  </Fragment>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  }

  let splitChangeBlockIdx = 0;
  return (
    <div
      ref={contentRef}
      data-testid="diff-overview-content"
      className="font-mono text-[12px] leading-[20px] tabular-nums"
    >
      {parsed.hunks.map((hunk, hi) => {
        let inChange = false;
        return (
          <div key={hi}>
            <div
              data-source-line={hunk.newStart - 0.5}
              className="diff-line-hunk px-3 py-1 border-y border-subtle/60 whitespace-pre text-[11px]"
            >
              {hunk.header}
            </div>
            {sideBySideRows(hunk).map((row, ri) => {
              const rowKind =
                row.left?.type === "del" && row.right?.type === "add"
                  ? "change"
                  : row.right?.type === "add"
                    ? "add"
                    : row.left?.type === "del"
                      ? "del"
                      : undefined;
              let hunkMarker: number | undefined;
              if (rowKind) {
                if (!inChange) {
                  hunkMarker = splitChangeBlockIdx;
                  splitChangeBlockIdx += 1;
                  inChange = true;
                }
              } else if (row.left?.type === "context" || row.right?.type === "context") {
                inChange = false;
              }
              return (
                <Fragment key={ri}>
                  {hunkMarker !== undefined && renderChangeActions?.(hunkMarker)}
                  <div
                    data-testid="diff-split-row"
                    data-diff-hunk={hunkMarker}
                    data-kind={rowKind}
                    data-line={row.right?.newLine ?? row.left?.newLine ?? undefined}
                    data-source-line={row.right?.newLine ?? row.left?.newLine ?? undefined}
                    className="group flex items-stretch border-b border-subtle/20"
                  >
                    {renderBlame && (
                      <span className="w-[138px] shrink-0 self-stretch px-2 flex items-center min-w-0 select-none">
                        {renderBlame(row.right ?? row.left)}
                      </span>
                    )}
                    <div className="flex flex-1 min-w-0">
                      {[row.left, row.right].map((cell, side) => (
                        <div
                          key={side}
                          className={`flex items-start w-1/2 min-w-0 ${
                            side === 1 ? "border-l border-subtle/60" : ""
                          } ${cell ? lineClass(cell.type) : "bg-surface/30"}`}
                        >
                          {cell ? (
                            <>
                              {renderLineAction && (
                                <span className="w-[16px] h-[20px] shrink-0 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                  {renderLineAction(cell, side === 1 ? "right" : "left")}
                                </span>
                              )}
                              <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                                {cell.type === "add" ? (cell.newLine ?? "") : (cell.oldLine ?? "")}
                              </span>
                              <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
                                {marker(cell.type)}
                              </span>
                              {cell.type === "meta" ? (
                                <span className="flex-1 whitespace-pre-wrap break-all pr-3">
                                  {t("diff.noNewline")}
                                </span>
                              ) : (
                                <span
                                  className="flex-1 whitespace-pre-wrap break-all pr-3"
                                  {...codeProps(cell.content, highlights?.get(cell.content))}
                                />
                              )}
                            </>
                          ) : (
                            <span className="px-2 text-ink-dim/50 select-none"> </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                  {row.left && renderAfterLine?.(row.left, "left")}
                  {row.right && renderAfterLine?.(row.right, "right")}
                </Fragment>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
