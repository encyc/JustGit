import { describe, expect, it } from "vitest";
import { activeHunkAt, centeredScrollTop } from "../utils/hunks";

describe("centeredScrollTop", () => {
  it("puts a hunk in the middle of the viewport", () => {
    // 1000px tall content, 200px viewport, hunk of 20px at y=500.
    expect(centeredScrollTop(500, 20, 200, 1000)).toBe(410);
  });

  it("clamps to the scrollable range at both ends", () => {
    expect(centeredScrollTop(0, 20, 200, 1000)).toBe(0);
    expect(centeredScrollTop(900, 20, 200, 1000)).toBe(800);
    // Content shorter than the viewport cannot scroll at all.
    expect(centeredScrollTop(50, 20, 200, 100)).toBe(0);
  });

  it("never returns NaN for missing layout numbers", () => {
    expect(centeredScrollTop(500, undefined as unknown as number, 0, 0)).toBe(0);
    expect(centeredScrollTop(NaN, 20, 200, 1000)).toBe(0);
  });
});

describe("activeHunkAt", () => {
  const tops = [0, 500, 900];

  it("starts on the first hunk at the top", () => {
    expect(activeHunkAt(tops, 0, 200, 2000)).toBe(0);
    expect(activeHunkAt(tops, 100, 200, 2000)).toBe(0);
  });

  it("advances when a hunk reaches the middle of the viewport", () => {
    // middle = 200 + 100 = 300, below the second hunk at 500
    expect(activeHunkAt(tops, 200, 200, 2000)).toBe(0);
    // middle = 410 + 100 = 510, second hunk reached
    expect(activeHunkAt(tops, 410, 200, 2000)).toBe(1);
    // middle = 800 + 100 = 900, third hunk reached
    expect(activeHunkAt(tops, 800, 200, 2000)).toBe(2);
  });

  it("counts the last hunk once the viewport hits the bottom", () => {
    expect(activeHunkAt(tops, 1800, 200, 2000)).toBe(2);
  });

  it("returns 0 without any hunk", () => {
    expect(activeHunkAt([], 100, 200, 2000)).toBe(0);
  });
});
