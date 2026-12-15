import { describe, it, expect } from "vitest";
import { splitPrDiff } from "../utils/prDiff";

describe("splitPrDiff", () => {
  it("splits a multi-file patch by path", () => {
    const patch =
      "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/src/new file.ts b/src/new file.ts\n--- /dev/null\n+++ b/src/new file.ts\n@@ -0,0 +1 @@\n+hi\n";
    const map = splitPrDiff(patch);
    expect([...map.keys()]).toEqual(["a.ts", "src/new file.ts"]);
    expect(map.get("a.ts")).toContain("@@ -1 +1 @@");
    expect(map.get("a.ts")).not.toContain("src/new file.ts");
    expect(map.get("src/new file.ts")).toContain("+hi");
  });

  it("returns an empty map for an empty patch", () => {
    expect(splitPrDiff("").size).toBe(0);
  });
});
