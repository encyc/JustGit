import type { BlameLine } from "../types/git";

/** Number of distinct author colors exposed as `--blame-N` theme variables. */
export const BLAME_AUTHOR_COLOR_COUNT = 8;

/** Git blame reports edited, uncommitted lines with the all-zero object id. */
export function isUncommittedBlame(line: Pick<BlameLine, "commitHash">): boolean {
  return /^0+$/.test(line.commitHash);
}

/** Index a full-file blame result by the line number in the viewed version. */
export function blameByLine(lines: readonly BlameLine[]): Map<number, BlameLine> {
  return new Map(lines.map((line) => [line.lineNo, line]));
}

/** Give every author in this file one stable, distinct color when possible. */
export function blameAuthorColors(lines: readonly BlameLine[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const line of lines) {
    if (isUncommittedBlame(line) || colors.has(line.author)) continue;
    colors.set(line.author, `var(--blame-${colors.size % BLAME_AUTHOR_COLOR_COUNT})`);
  }
  return colors;
}
