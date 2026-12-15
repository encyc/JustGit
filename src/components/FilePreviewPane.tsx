import { useEffect, useMemo, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { getCommitFileContent, getWorktreeFileContent } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import type { FileContentPreview } from "../types/git";

export type PreviewKind =
  | "markdown"
  | "json"
  | "jsonl"
  | "csv"
  | "tsv"
  | "text";

export function previewKindForPath(path: string): PreviewKind {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  if (ext === "json") return "json";
  if (ext === "jsonl" || ext === "ndjson") return "jsonl";
  if (ext === "csv") return "csv";
  if (ext === "tsv" || ext === "tab") return "tsv";
  return "text";
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function safeHref(href: string): string | undefined {
  const trimmed = href.trim();
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(trimmed)) return trimmed;
  return undefined;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const tokenRe =
    /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const out: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      out.push(text.slice(last, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;
    if (token.startsWith("**")) {
      out.push(
        <strong key={key} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`")) {
      out.push(
        <code
          key={key}
          className="px-1 py-0.5 rounded bg-elevated font-mono text-[0.92em] text-lane-2"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = linkMatch ? safeHref(linkMatch[2]) : undefined;
      out.push(
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-accent underline underline-offset-2"
        >
          {linkMatch?.[1] ?? token}
        </a>
      );
    } else if (token.startsWith("*")) {
      out.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function MarkdownPreview({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const nodes: ReactNode[] = [];
    let i = 0;
    let key = 0;

    const isTableSep = (line: string) =>
      /^\s*\|?\s*:?-{3,}/.test(line) && line.includes("-");

    while (i < lines.length) {
      const line = lines[i];

      const fence = /^```(\w+)?\s*$/.exec(line);
      if (fence) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        nodes.push(
          <pre
            key={`code-${key++}`}
            className="my-2 p-2.5 rounded-[3px] bg-canvas border border-subtle overflow-x-auto font-mono leading-[1.55] whitespace-pre"
            style={{ fontSize: "0.92em" }}
          >
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        continue;
      }

      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        const sizes = ["1.5em", "1.3em", "1.15em", "1.05em", "1em", "0.95em"];
        const HeadingTag = (
          ["h1", "h2", "h3", "h4", "h5", "h6"] as const
        )[level - 1];
        nodes.push(
          <HeadingTag
            key={`h-${key++}`}
            className="mt-3 mb-1 font-semibold text-ink first:mt-0"
            style={{ fontSize: sizes[level - 1] }}
          >
            {renderInline(heading[2], `h-${key}`)}
          </HeadingTag>
        );
        i += 1;
        continue;
      }

      if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
        nodes.push(
          <hr key={`hr-${key++}`} className="my-3 border-subtle" />
        );
        i += 1;
        continue;
      }

      if (/^\s*>/.test(line)) {
        const quote: string[] = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        nodes.push(
          <blockquote
            key={`quote-${key++}`}
            className="my-2 pl-3 border-l-2 border-subtle text-ink-muted"
          >
            {quote.map((q, qi) => (
              <p key={qi}>{renderInline(q, `q-${key}-${qi}`)}</p>
            ))}
          </blockquote>
        );
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i += 1;
        }
        nodes.push(
          <ul
            key={`ul-${key++}`}
            className="my-1.5 pl-5 list-disc space-y-0.5"
          >
            {items.map((item, ii) => (
              <li key={ii}>{renderInline(item, `ul-${key}-${ii}`)}</li>
            ))}
          </ul>
        );
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i += 1;
        }
        nodes.push(
          <ol
            key={`ol-${key++}`}
            className="my-1.5 pl-5 list-decimal space-y-0.5"
          >
            {items.map((item, ii) => (
              <li key={ii}>{renderInline(item, `ol-${key}-${ii}`)}</li>
            ))}
          </ol>
        );
        continue;
      }

      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        isTableSep(lines[i + 1])
      ) {
        const header = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (
          i < lines.length &&
          lines[i].trim().length > 0 &&
          lines[i].includes("|")
        ) {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        nodes.push(
          <div key={`table-${key++}`} className="my-2 overflow-x-auto">
            <table className="border-collapse text-[0.92em]">
              <thead>
                <tr>
                  {header.map((cell, ci) => (
                    <th
                      key={ci}
                      className="border border-subtle px-2 py-1 text-left font-semibold bg-canvas"
                    >
                      {renderInline(cell, `th-${key}-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td
                        key={ci}
                        className="border border-subtle px-2 py-1 align-top"
                      >
                        {renderInline(cell, `td-${key}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      if (line.trim() === "") {
        i += 1;
        continue;
      }

      const para: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^```/.test(lines[i]) &&
        !/^\s*([-*+]|\d+\.|>)\s+/.test(lines[i]) &&
        !/^\s*(---+|\*\*\*+|___+)\s*$/.test(lines[i])
      ) {
        para.push(lines[i]);
        i += 1;
      }
      nodes.push(
        <p key={`p-${key++}`} className="my-1.5 leading-[1.65]">
          {para.map((p, pi) => (
            <span key={pi}>
              {renderInline(p, `p-${key}-${pi}`)}
              {pi < para.length - 1 && <br />}
            </span>
          ))}
        </p>
      );
    }
    return nodes;
  }, [content]);

  return <div className="text-ink">{blocks}</div>;
}

function SourceLines({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return (
    <div className="font-mono leading-[1.55]">
      {lines.map((line, i) => (
        <div key={i} className="flex">
          <span className="w-[42px] pr-3 shrink-0 text-right text-ink-dim select-none">
            {i + 1}
          </span>
          <span className="whitespace-pre-wrap break-all flex-1">
            {line || " "}
          </span>
        </div>
      ))}
    </div>
  );
}

export function FilePreviewPane({ onClose }: { onClose: () => void }) {
  const {
    selectedFile,
    repoPath,
    activeWorktreePath,
    snapshot,
    settings,
  } = useJustGitStore();
  const { t, errorText } = useI18n();
  const [preview, setPreview] = useState<FileContentPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);

  const selectedPath = selectedFile?.path ?? null;
  const kind = selectedPath ? previewKindForPath(selectedPath) : "text";

  useEffect(() => {
    if (!selectedFile) {
      setPreview(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPreview(null);

    const request =
      selectedFile.source === "wip"
        ? getWorktreeFileContent(
            activeWorktreePath ?? repoPath ?? "",
            selectedFile.path
          )
        : getCommitFileContent(
            repoPath ?? "",
            selectedFile.hash,
            selectedFile.path
          );

    void request
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(errorText(e));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedFile,
    repoPath,
    activeWorktreePath,
    snapshot?.activeStatus.headOid,
    settings.global.locale,
  ]);

  const content = preview?.content ?? null;

  const body = useMemo(() => {
    if (!selectedFile) return null;
    if (loading) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.loading")}
        </div>
      );
    }
    if (error) {
      return <div className="p-3 text-xs text-danger">{error}</div>;
    }
    if (!preview || !preview.exists) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.missing")}
        </div>
      );
    }
    if (preview.binary) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.binary")}
        </div>
      );
    }
    if (content === null) {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.unsupported")}
        </div>
      );
    }
    if (content === "") {
      return (
        <div className="p-3 text-xs text-ink-dim">
          {t("preview.empty")}
        </div>
      );
    }

    if (kind === "markdown") {
      return <MarkdownPreview content={content} />;
    }

    if (kind === "json") {
      let pretty = content;
      try {
        pretty = JSON.stringify(JSON.parse(content), null, 2);
      } catch {
        // keep raw content when invalid JSON
      }
      return <SourceLines content={pretty} />;
    }

    if (kind === "jsonl") {
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const pretty = lines
        .map((line) => {
          try {
            return JSON.stringify(JSON.parse(line), null, 2);
          } catch {
            return line;
          }
        })
        .join("\n\n");
      return <SourceLines content={pretty} />;
    }

    if (kind === "csv" || kind === "tsv") {
      const rows = parseDelimited(content, kind === "csv" ? "," : "\t");
      if (rows.length === 0) {
        return (
          <div className="p-3 text-xs text-ink-dim">
            {t("preview.empty")}
          </div>
        );
      }
      const [header, ...bodyRows] = rows;
      return (
        <div className="overflow-x-auto">
          <table className="border-collapse text-[0.92em]">
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th
                    key={ci}
                    className="border border-subtle px-2 py-1 text-left font-semibold bg-canvas whitespace-nowrap"
                  >
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td
                      key={ci}
                      className="border border-subtle px-2 py-1 align-top whitespace-pre-wrap"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    return <SourceLines content={content} />;
  }, [
    selectedFile,
    loading,
    error,
    preview,
    content,
    kind,
    t,
  ]);

  const zoomBtn =
    "h-[18px] w-[20px] rounded-[2px] text-[11px] leading-none text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer";

  return (
    <aside
      data-testid="file-preview-pane"
      className="w-[360px] shrink-0 border-l border-subtle bg-surface flex flex-col min-h-0 min-w-0"
    >
      <div className="h-[26px] px-2 border-b border-subtle/60 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted truncate">
          {t("preview.title")}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-label={t("preview.zoomOut")}
            title={t("preview.zoomOut")}
            onClick={() => setZoom((z) => Math.max(70, z - 10))}
            className={zoomBtn}
          >
            −
          </button>
          <button
            type="button"
            aria-label={t("preview.zoomReset")}
            title={t("preview.zoomReset")}
            onClick={() => setZoom(100)}
            className="h-[18px] px-1 rounded-[2px] text-[10px] font-mono text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
          >
            {zoom}%
          </button>
          <button
            type="button"
            aria-label={t("preview.zoomIn")}
            title={t("preview.zoomIn")}
            onClick={() => setZoom((z) => Math.min(180, z + 10))}
            className={zoomBtn}
          >
            +
          </button>
          <button
            type="button"
            aria-label={t("preview.close")}
            title={t("preview.close")}
            onClick={onClose}
            className="p-0.5 rounded-[2px] text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3">
        <div style={{ fontSize: `${(12 * zoom) / 100}px` }}>{body}</div>
      </div>
    </aside>
  );
}
