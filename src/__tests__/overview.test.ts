import { describe, it, expect } from "vitest";
import {
  buildOverviewBands,
  visibleLineRange,
  type OverviewRowMeasure,
} from "../utils/overview";

const row = (
  top: number,
  height: number,
  kind: OverviewRowMeasure["kind"],
  newLine: number | null = null
): OverviewRowMeasure => ({ top, height, kind, newLine });

describe("buildOverviewBands", () => {
  it("merges an adjacent delete run and add run into one change band in pixel space", () => {
    const rows = [
      row(0, 19, null, 1),
      row(19, 19, "del", 2),
      row(38, 19, "add", 2),
      row(57, 19, null, 3),
      row(76, 19, "add", 4),
      row(95, 19, null, 5),
    ];
    const bands = buildOverviewBands(rows, 190);
    expect(bands).toEqual([
      { topPct: 10, heightPct: 20, type: "change" },
      { topPct: 40, heightPct: 10, type: "add" },
    ]);
  });

  it("does not merge across a non-change row such as a hunk header", () => {
    const rows = [row(0, 19, "del", 1), row(19, 20, null), row(39, 19, "add", 1)];
    const bands = buildOverviewBands(rows, 58);
    expect(bands.map((b) => b.type)).toEqual(["del", "add"]);
  });

  it("treats a single split-view change row as one change band", () => {
    const bands = buildOverviewBands([row(0, 19, "change", 3)], 100);
    expect(bands).toEqual([{ topPct: 0, heightPct: 19, type: "change" }]);
  });

  it("returns no bands when the content has no height", () => {
    expect(buildOverviewBands([row(0, 19, "add", 1)], 0)).toEqual([]);
  });
});

describe("visibleLineRange", () => {
  const rows = [
    row(0, 19, null, 1),
    row(19, 19, null, 2),
    row(38, 19, "change", 3),
    row(57, 19, null, 4),
    row(76, 19, null, 5),
  ];

  it("reports the first and last new-file line intersecting the viewport", () => {
    expect(visibleLineRange(rows, 0, 38)).toEqual({ start: 1, end: 2 });
    expect(visibleLineRange(rows, 30, 40)).toEqual({ start: 2, end: 4 });
    expect(visibleLineRange(rows, 76, 19)).toEqual({ start: 5, end: 5 });
  });

  it("ignores rows without a new-file line and returns null when nothing intersects", () => {
    expect(visibleLineRange([row(0, 19, "del", null)], 0, 19)).toBeNull();
    expect(visibleLineRange(rows, 500, 19)).toBeNull();
  });
});
