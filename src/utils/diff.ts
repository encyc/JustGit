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

export function isChangeLine(line: DiffLine | null | undefined): boolean {
  return line?.type === "add" || line?.type === "del";
}

/**
 * Counts distinct contiguous change blocks (runs of add/del lines separated by
 * context lines or hunk boundaries). Works identically in both patch mode and
 * full-file mode (where git emits a single `@@` hunk covering the whole file).
 */
export function countChangeBlocks(parsed: ParsedDiff): number {
  let count = 0;
  for (const hunk of parsed.hunks) {
    let inChange = false;
    for (const line of hunk.lines) {
      if (isChangeLine(line)) {
        if (!inChange) {
          count += 1;
          inChange = true;
        }
      } else if (line.type === "context") {
        inChange = false;
      }
    }
  }
  return count;
}

/**
 * Builds a minimal zero-context unified diff patch (`git apply --unidiff-zero`)
 * targeting only the `changeIndex`-th contiguous change block in `parsed`.
 * Works identically in diff-only and full-file modes.
 */
export function buildChangeBlockPatch(
  filePath: string,
  parsed: ParsedDiff,
  changeIndex: number
): string | null {
  let currentBlock = 0;

  for (const hunk of parsed.hunks) {
    let i = 0;
    while (i < hunk.lines.length) {
      if (!isChangeLine(hunk.lines[i])) {
        i += 1;
        continue;
      }

      const start = i;
      let end = i;
      while (
        end + 1 < hunk.lines.length &&
        (isChangeLine(hunk.lines[end + 1]) ||
          hunk.lines[end + 1].type === "meta")
      ) {
        end += 1;
      }

      if (currentBlock === changeIndex) {
        const blockLines = hunk.lines.slice(start, end + 1);
        let oldCount = 0;
        let newCount = 0;
        let firstDelOld: number | null = null;
        let firstAddNew: number | null = null;

        for (const l of blockLines) {
          if (l.type === "del") {
            oldCount += 1;
            if (firstDelOld === null) firstDelOld = l.oldLine;
          } else if (l.type === "add") {
            newCount += 1;
            if (firstAddNew === null) firstAddNew = l.newLine;
          }
        }

        // Locate preceding old/new line numbers for pure-add or pure-delete blocks.
        let prevOld = hunk.oldStart > 0 ? hunk.oldStart - 1 : 0;
        let prevNew = hunk.newStart > 0 ? hunk.newStart - 1 : 0;
        for (let k = 0; k < start; k += 1) {
          const prev = hunk.lines[k];
          if (prev.oldLine !== null) prevOld = prev.oldLine;
          if (prev.newLine !== null) prevNew = prev.newLine;
        }

        const oldStart = oldCount > 0 ? (firstDelOld ?? prevOld + 1) : prevOld;
        const newStart = newCount > 0 ? (firstAddNew ?? prevNew + 1) : prevNew;

        const body = blockLines.map((l) => {
          if (l.type === "add") return `+${l.content}`;
          if (l.type === "del") return `-${l.content}`;
          if (l.type === "meta") return l.content;
          return ` ${l.content}`;
        });

        const normalizedPath = filePath.replace(/^\/+/, "");
        return [
          `diff --git a/${normalizedPath} b/${normalizedPath}`,
          `--- a/${normalizedPath}`,
          `+++ b/${normalizedPath}`,
          `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
          ...body,
          "",
        ].join("\n");
      }

      currentBlock += 1;
      i = end + 1;
    }
  }

  return null;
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

