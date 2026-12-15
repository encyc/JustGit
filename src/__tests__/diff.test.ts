import { describe, it, expect } from "vitest";
import { parseUnifiedDiff, sideBySideRows } from "../utils/diff";

describe("parseUnifiedDiff", () => {
  it("returns empty result for empty input", () => {
    expect(parseUnifiedDiff("")).toEqual({ isBinary: false, hunks: [] });
  });

  it("detects binary diffs", () => {
    expect(parseUnifiedDiff("Binary files a/x.png and b/x.png differ\n")).toEqual({
      isBinary: true,
      hunks: [],
    });
  });

  it("parses hunks with CRLF, add/del/context, and no-newline marker", () => {
    const raw =
      "diff --git a/a.ts b/a.ts\r\n" +
      "index 111..222 100644\r\n" +
      "--- a/a.ts\r\n" +
      "+++ b/a.ts\r\n" +
      "@@ -1,2 +1,2 @@\r\n" +
      " const a = 1;\r\n" +
      "-const b = 2;\r\n" +
      "+const b = 3;\r\n" +
      "\\ No newline at end of file\r\n";

    const parsed = parseUnifiedDiff(raw);
    expect(parsed.isBinary).toBe(false);
    expect(parsed.hunks).toHaveLength(1);
    const hunk = parsed.hunks[0];
    expect(hunk.oldStart).toBe(1);
    expect(hunk.oldLines).toBe(2);
    expect(hunk.newStart).toBe(1);
    expect(hunk.newLines).toBe(2);
    expect(hunk.lines).toEqual([
      { type: "context", oldLine: 1, newLine: 1, content: "const a = 1;" },
      { type: "del", oldLine: 2, newLine: null, content: "const b = 2;" },
      { type: "add", oldLine: null, newLine: 2, content: "const b = 3;" },
      { type: "meta", oldLine: null, newLine: null, content: "\\ No newline at end of file" },
    ]);
  });

  it("defaults omitted hunk line counts to 1", () => {
    const parsed = parseUnifiedDiff("@@ -5 +5 @@\n-old\n+new\n");
    expect(parsed.hunks[0].oldLines).toBe(1);
    expect(parsed.hunks[0].newLines).toBe(1);
  });
});

describe("sideBySideRows", () => {
  it("pairs deletions and additions, keeping context rows aligned", () => {
    const parsed = parseUnifiedDiff(
      "@@ -1,4 +1,4 @@\n" +
        " same\n" +
        "-old1\n" +
        "-old2\n" +
        "+new1\n" +
        " same2\n"
    );
    const rows = sideBySideRows(parsed.hunks[0]);
    expect(rows).toHaveLength(4);
    expect(rows[0].left?.content).toBe("same");
    expect(rows[0].right?.content).toBe("same");
    expect(rows[1].left?.content).toBe("old1");
    expect(rows[1].right?.content).toBe("new1");
    expect(rows[2].left?.content).toBe("old2");
    expect(rows[2].right).toBeNull();
    expect(rows[3].left?.content).toBe("same2");
    expect(rows[3].right?.content).toBe("same2");
  });

  it("pads deletions when additions are longer", () => {
    const parsed = parseUnifiedDiff("@@ -1 +1,2 @@\n-old\n+new1\n+new2\n");
    const rows = sideBySideRows(parsed.hunks[0]);
    expect(rows).toHaveLength(2);
    expect(rows[0].left?.content).toBe("old");
    expect(rows[0].right?.content).toBe("new1");
    expect(rows[1].left).toBeNull();
    expect(rows[1].right?.content).toBe("new2");
  });
});
