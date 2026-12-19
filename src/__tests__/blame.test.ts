import { describe, expect, it } from "vitest";
import { blameByLine, blameAuthorColors, isUncommittedBlame } from "../utils/blame";
import type { BlameLine } from "../types/git";

function line(overrides: Partial<BlameLine> = {}): BlameLine {
  return {
    lineNo: 1,
    commitHash: "1111111111111111111111111111111111111111",
    origLine: 1,
    author: "Alice",
    time: 1,
    summary: "first",
    content: "const a = 1;",
    ...overrides,
  };
}

describe("blame", () => {
  it("indexes blame by the line in the viewed file", () => {
    const rows = [line(), line({ lineNo: 4, author: "Bob", content: "x" })];
    const byLine = blameByLine(rows);
    expect(byLine.get(1)?.author).toBe("Alice");
    expect(byLine.get(4)?.content).toBe("x");
    expect(byLine.get(2)).toBeUndefined();
  });

  it("gives different authors different colors and keeps one color per author", () => {
    const colors = blameAuthorColors([
      line(),
      line({ lineNo: 2, author: "Bob" }),
      line({ lineNo: 3, author: "Alice" }),
    ]);
    expect(colors.get("Alice")).toBe("var(--blame-0)");
    expect(colors.get("Bob")).toBe("var(--blame-1)");
    expect(colors.size).toBe(2);
  });

  it("does not assign a color to uncommitted rows", () => {
    const pending = line({
      lineNo: 2,
      commitHash: "0000000000000000000000000000000000000000",
      author: "Not Committed Yet",
    });
    expect(isUncommittedBlame(pending)).toBe(true);
    expect(blameAuthorColors([pending]).size).toBe(0);
  });
});
