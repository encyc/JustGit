export type DiffLineType = "add" | "del" | "context" | "meta";

export interface DiffLine {
  type: DiffLineType;
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface ParsedDiff {
  isBinary: boolean;
  hunks: DiffHunk[];
}

export interface SideBySideRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function parseUnifiedDiff(raw: string): ParsedDiff {
  if (!raw) return { isBinary: false, hunks: [] };

  const isBinary =
    /^Binary files .* differ$/m.test(raw) || /^GIT binary patch$/m.test(raw);
  if (isBinary) return { isBinary: true, hunks: [] };

  const normalized = raw.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of rawLines) {
    const match = HUNK_RE.exec(line);
    if (match) {
      const oldStart = Number(match[1]);
      const oldLines = match[2] === undefined ? 1 : Number(match[2]);
      const newStart = Number(match[3]);
      const newLines = match[4] === undefined ? 1 : Number(match[4]);
      current = {
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines: [],
      };
      hunks.push(current);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }

    if (!current) continue;

    if (line.startsWith("\\")) {
      current.lines.push({
        type: "meta",
        oldLine: null,
        newLine: null,
        content: line,
      });
      continue;
    }

    if (line.startsWith("+")) {
      current.lines.push({
        type: "add",
        oldLine: null,
        newLine,
        content: line.slice(1),
      });
      newLine += 1;
    } else if (line.startsWith("-")) {
      current.lines.push({
        type: "del",
        oldLine,
        newLine: null,
        content: line.slice(1),
      });
      oldLine += 1;
    } else if (line.startsWith(" ")) {
      current.lines.push({
        type: "context",
        oldLine,
        newLine,
        content: line.slice(1),
      });
      oldLine += 1;
      newLine += 1;
    } else {
      current.lines.push({
        type: "context",
        oldLine,
        newLine,
        content: line,
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { isBinary: false, hunks };
}

export function sideBySideRows(hunk: DiffHunk): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let deletions: DiffLine[] = [];
  let additions: DiffLine[] = [];

  const flush = () => {
    const count = Math.max(deletions.length, additions.length);
    for (let i = 0; i < count; i++) {
      rows.push({
        left: deletions[i] ?? null,
        right: additions[i] ?? null,
      });
    }
    deletions = [];
    additions = [];
  };

  for (const line of hunk.lines) {
    if (line.type === "del") {
      deletions.push(line);
    } else if (line.type === "add") {
      additions.push(line);
    } else {
      flush();
      if (line.type === "context") {
        rows.push({ left: line, right: line });
      } else {
        rows.push({ left: line, right: null });
      }
    }
  }
  flush();
  return rows;
}

export type OverviewMarkerType = "add" | "del" | "change";

