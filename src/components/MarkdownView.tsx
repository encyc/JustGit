import { useMemo, type ReactNode } from "react";
import { highlightLines, languageForFence } from "../utils/highlight";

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

export function MarkdownView({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const nodes: ReactNode[] = [];
    let i = 0;
    let key = 0;

    const isTableSep = (line: string) =>
      /^\s*\|?\s*:?-{3,}/.test(line) && line.includes("-");

    while (i < lines.length) {
      const line = lines[i];
      // Blocks carry the 1-based source line they start on (`data-source-line`),
      // which scrolls them in step with the file's raw view.
      const start = i + 1;

      const fence = /^```([\w+#.-]+)?\s*$/.exec(line);
      if (fence) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        const language = languageForFence(fence[1]);
        const highlighted = language
          ? highlightLines(codeLines.join("\n"), language)
          : null;
        nodes.push(
          <pre
            key={`code-${key++}`}
            data-source-line={start}
            data-language={language ?? undefined}
            className="my-2 p-2.5 rounded-[3px] bg-canvas border border-subtle overflow-x-auto font-mono leading-[1.55] whitespace-pre"
            style={{ fontSize: "0.92em" }}
          >
            <code className="block">
              {codeLines.map((codeLine, ci) => (
                <span
                  key={ci}
                  data-source-line={start + ci + 1}
                  className="block"
                  {...(highlighted
                    ? {
                        dangerouslySetInnerHTML: {
                          __html: highlighted[ci] || " ",
                        },
                      }
                    : { children: codeLine || " " })}
                />
              ))}
            </code>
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
            data-source-line={start}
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
          <hr
            key={`hr-${key++}`}
            data-source-line={start}
            className="my-3 border-subtle"
          />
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
              <p key={qi} data-source-line={start + qi}>
                {renderInline(q, `q-${key}-${qi}`)}
              </p>
            ))}
          </blockquote>
        );
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items: { line: number; text: string }[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push({ line: i + 1, text: lines[i].replace(/^\s*[-*+]\s+/, "") });
          i += 1;
        }
        nodes.push(
          <ul
            key={`ul-${key++}`}
            className="my-1.5 pl-5 list-disc space-y-0.5"
          >
            {items.map((item, ii) => (
              <li key={ii} data-source-line={item.line}>
                {renderInline(item.text, `ul-${key}-${ii}`)}
              </li>
            ))}
          </ul>
        );
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items: { line: number; text: string }[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push({ line: i + 1, text: lines[i].replace(/^\s*\d+\.\s+/, "") });
          i += 1;
        }
        nodes.push(
          <ol
            key={`ol-${key++}`}
            className="my-1.5 pl-5 list-decimal space-y-0.5"
          >
            {items.map((item, ii) => (
              <li key={ii} data-source-line={item.line}>
                {renderInline(item.text, `ol-${key}-${ii}`)}
              </li>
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
        const rowLines: number[] = [];
        while (
          i < lines.length &&
          lines[i].trim().length > 0 &&
          lines[i].includes("|")
        ) {
          rows.push(splitTableRow(lines[i]));
          rowLines.push(i + 1);
          i += 1;
        }
        nodes.push(
          <div key={`table-${key++}`} className="my-2 overflow-x-auto">
            <table className="border-collapse text-[0.92em]">
              <thead>
                <tr data-source-line={start}>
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
                  <tr key={ri} data-source-line={rowLines[ri]}>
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
        <p
          key={`p-${key++}`}
          data-source-line={start}
          className="my-1.5 leading-[1.65]"
        >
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
