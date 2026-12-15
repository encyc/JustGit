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

export interface OverviewMarker {
  startLine: number;
  endLine: number;
  type: OverviewMarkerType;
}

/** Build new-file line markers for the overview ruler from parsed diff hunks. */
export function buildOverviewMarkers(parsed: ParsedDiff): OverviewMarker[] {
  const lineTypes = new Map<number, OverviewMarkerType>();
  const mergeType = (
    existing: OverviewMarkerType | undefined,
    incoming: OverviewMarkerType
  ): OverviewMarkerType => {
    if (!existing) return incoming;
    if (existing === incoming) return existing;
    return "change";
  };

  for (const hunk of parsed.hunks) {
    let cursor = Math.max(1, hunk.newStart || 1);
    for (const line of hunk.lines) {
      if (line.type === "add") {
        const lineNo = Math.max(1, line.newLine ?? cursor);
        lineTypes.set(lineNo, mergeType(lineTypes.get(lineNo), "add"));
        cursor = lineNo + 1;
      } else if (line.type === "del") {
        const lineNo = Math.max(1, cursor);
        lineTypes.set(lineNo, mergeType(lineTypes.get(lineNo), "del"));
      } else if (line.type === "context") {
        cursor = Math.max(cursor, (line.newLine ?? cursor) + 1);
      }
    }
  }

  const sorted = Array.from(lineTypes.entries()).sort((a, b) => a[0] - b[0]);
  const markers: OverviewMarker[] = [];
  for (const [line, type] of sorted) {
    const last = markers[markers.length - 1];
    if (last && last.type === type && line <= last.endLine + 1) {
      last.endLine = line;
    } else {
      markers.push({ startLine: line, endLine: line, type });
    }
  }
  return markers;
}
