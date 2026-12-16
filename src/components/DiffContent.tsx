import { Fragment, type ReactNode, type Ref } from "react";
import { sideBySideRows, type DiffLine, type ParsedDiff } from "../utils/diff";
import { useI18n } from "../i18n/useI18n";

export interface DiffContentProps {
  parsed: ParsedDiff;
  viewMode: "inline" | "split";
  contentRef?: Ref<HTMLDivElement>;
  renderAfterLine?: (line: DiffLine, side: "left" | "right") => ReactNode;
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
}: DiffContentProps) {
  const { t } = useI18n();

  if (viewMode === "inline") {
    return (
      <div
        ref={contentRef}
        data-testid="diff-overview-content"
        className="font-mono text-[12px] leading-[19px]"
      >
        {parsed.hunks.map((hunk, hi) => (
          <div key={hi}>
            <div
              data-source-line={hunk.newStart - 0.5}
              className="diff-line-hunk px-3 py-0.5 border-y border-subtle/60 bg-surface/50 whitespace-pre text-[11px]"
            >
              {hunk.header}
            </div>
            {hunk.lines.map((line, li) => (
              <Fragment key={li}>
                <div
                  data-testid="diff-line"
                  data-kind={
                    line.type === "add" || line.type === "del"
                      ? line.type
                      : undefined
                  }
                  data-line={line.newLine ?? undefined}
                  data-source-line={line.newLine ?? undefined}
                  className={`flex items-start ${lineClass(line.type)}`}
                >
                  <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                    {line.oldLine ?? ""}
                  </span>
                  <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                    {line.newLine ?? ""}
                  </span>
                  <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
                    {marker(line.type)}
                  </span>
                  <span className="flex-1 whitespace-pre-wrap break-all pr-4">
                    {line.type === "meta"
                      ? line.content.includes("No newline")
                        ? t("diff.noNewline")
                        : line.content
                      : line.content || " "}
                  </span>
                </div>
                {renderAfterLine?.(line, "right")}
              </Fragment>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={contentRef}
      data-testid="diff-overview-content"
      className="font-mono text-[12px] leading-[19px]"
    >
      {parsed.hunks.map((hunk, hi) => (
        <div key={hi}>
          <div
            data-source-line={hunk.newStart - 0.5}
            className="diff-line-hunk px-3 py-0.5 border-y border-subtle/60 bg-surface/50 whitespace-pre text-[11px]"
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
            return (
              <Fragment key={ri}>
                <div
                  data-testid="diff-split-row"
                  data-kind={rowKind}
                  data-line={row.right?.newLine ?? row.left?.newLine ?? undefined}
                  data-source-line={
                    row.right?.newLine ?? row.left?.newLine ?? undefined
                  }
                  className="flex items-stretch border-b border-subtle/20"
                >
                  {[row.left, row.right].map((cell, side) => (
                    <div
                      key={side}
                      className={`flex items-start w-1/2 min-w-0 ${
                        side === 1 ? "border-l border-subtle/60" : ""
                      } ${cell ? lineClass(cell.type) : "bg-surface/30"}`}
                    >
                      {cell ? (
                        <>
                          <span className="w-[38px] shrink-0 pr-2 text-right text-ink-dim select-none">
                            {cell.type === "add"
                              ? cell.newLine ?? ""
                              : cell.oldLine ?? ""}
                          </span>
                          <span className="w-[18px] shrink-0 text-center select-none text-ink-dim">
                            {marker(cell.type)}
                          </span>
                          <span className="flex-1 whitespace-pre-wrap break-all pr-3">
                            {cell.type === "meta"
                              ? t("diff.noNewline")
                              : cell.content || " "}
                          </span>
                        </>
                      ) : (
                        <span className="px-2 text-ink-dim/50 select-none">
                          {" "}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                {row.left && renderAfterLine?.(row.left, "left")}
                {row.right && renderAfterLine?.(row.right, "right")}
              </Fragment>
            );
          })}
        </div>
      ))}
    </div>
  );
}
