export interface ConflictHunk {
  id: number;
  currentLabel: string;
  incomingLabel: string;
  currentLines: string[];
  baseLines: string[] | null;
  incomingLines: string[];
  startLine: number;
}

export type ConflictSegment =
  | { kind: "context"; startLine: number; lines: string[] }
  | { kind: "conflict"; hunk: ConflictHunk };

export type HunkChoice = "current" | "incoming" | "both" | "custom";

export interface HunkResolution {
  choice: HunkChoice;
  customText?: string;
}

/**
 * Parses a git working-tree file containing standard or diff3 conflict markers
 * (`<<<<<<<`, optional `|||||||`, `=======`, `>>>>>>>`) into alternating
 * context and conflict segments.
 */
export function parseConflictSegments(text: string): ConflictSegment[] {
  const lines = text.split("\n");
  const segments: ConflictSegment[] = [];
  let contextLines: string[] = [];
  let contextStart = 1;
  let hunkId = 0;

  const flushContext = () => {
    if (contextLines.length > 0) {
      segments.push({
        kind: "context",
        startLine: contextStart,
        lines: contextLines,
      });
      contextLines = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("<<<<<<<")) {
      const startIdx = i;
      const currentLabel = line.slice(7).trim() || "Current";
      const currentLines: string[] = [];
      let baseLines: string[] | null = null;
      const incomingLines: string[] = [];
      let incomingLabel = "Incoming";

      let section: "current" | "base" | "incoming" = "current";
      let closed = false;
      i += 1;

      while (i < lines.length) {
        const cur = lines[i];
        if (section === "current" && cur.startsWith("|||||||")) {
          baseLines = [];
          section = "base";
        } else if (section !== "incoming" && cur.startsWith("=======")) {
          section = "incoming";
        } else if (section === "incoming" && cur.startsWith(">>>>>>>")) {
          incomingLabel = cur.slice(7).trim() || "Incoming";
          closed = true;
          i += 1;
          break;
        } else if (section === "current") {
          currentLines.push(cur);
        } else if (section === "base") {
          baseLines?.push(cur);
        } else {
          incomingLines.push(cur);
        }
        i += 1;
      }

      if (closed) {
        flushContext();
        hunkId += 1;
        segments.push({
          kind: "conflict",
          hunk: {
            id: hunkId,
            currentLabel,
            incomingLabel,
            currentLines,
            baseLines,
            incomingLines,
            startLine: startIdx + 1,
          },
        });
        contextStart = i + 1;
      } else {
        // Malformed / unclosed marker: treat as plain context lines.
        if (contextLines.length === 0) contextStart = startIdx + 1;
        for (let k = startIdx; k < lines.length; k += 1) {
          contextLines.push(lines[k]);
        }
      }
      continue;
    }

    if (contextLines.length === 0) contextStart = i + 1;
    contextLines.push(line);
    i += 1;
  }

  flushContext();
  return segments;
}

export function resolveHunkLines(
  hunk: ConflictHunk,
  resolution: HunkResolution | undefined,
): string[] {
  if (!resolution) {
    return [
      `<<<<<<< ${hunk.currentLabel}`,
      ...hunk.currentLines,
      "=======",
      ...hunk.incomingLines,
      `>>>>>>> ${hunk.incomingLabel}`,
    ];
  }
  if (resolution.choice === "current") return hunk.currentLines;
  if (resolution.choice === "incoming") return hunk.incomingLines;
  if (resolution.choice === "both") {
    return [...hunk.currentLines, ...hunk.incomingLines];
  }
  return (resolution.customText ?? "").split("\n");
}

export function buildMergedText(
  segments: ConflictSegment[],
  resolutions: Record<number, HunkResolution>,
): string {
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.kind === "context") {
      out.push(...seg.lines);
    } else {
      out.push(...resolveHunkLines(seg.hunk, resolutions[seg.hunk.id]));
    }
  }
  return out.join("\n");
}
