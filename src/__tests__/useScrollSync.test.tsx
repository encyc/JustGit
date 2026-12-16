import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  mirroredScrollTop,
  positionAt,
  topAt,
  useScrollSync,
  type LineAnchor,
} from "../components/useScrollSync";

// A raw view: lines 1-3 at 20px each.
const raw: LineAnchor[] = [
  { line: 1, top: 0 },
  { line: 2, top: 20 },
  { line: 3, top: 40 },
];
// The same file rendered: one block for lines 1-2, then line 3, 10px lower.
const rendered: LineAnchor[] = [
  { line: 1, top: 10 },
  { line: 3, top: 50 },
];

const scroller = (scrollTop: number, scrollHeight = 0) =>
  ({ scrollTop, scrollHeight, clientHeight: 0 }) as HTMLElement;

describe("positionAt / topAt", () => {
  it("reads a scroll top as a source position and writes one back", () => {
    expect(positionAt(raw, 0, 0)).toBe(1);
    expect(positionAt(raw, 30, 0)).toBe(2.5);
    // Past the last line the rest of the content counts as one more line.
    expect(positionAt(raw, 50, 60)).toBe(3.5);

    expect(topAt(rendered, 1, 0)).toBe(10);
    expect(topAt(rendered, 2.5, 0)).toBe(40);
    expect(topAt(rendered, 3, 0)).toBe(50);
  });

  it("lands on the nearest line a view actually shows", () => {
    // Above the first line a hunk-only diff shows: that first line.
    expect(positionAt([{ line: 108, top: 30 }], 10, 100)).toBe(108);
    expect(topAt(raw, 0.5, 0)).toBe(0);
    // Past the last line a rendered view knows: where that line starts.
    expect(topAt(rendered, 12, 0)).toBe(50);

    expect(positionAt([], 50, 100)).toBe(0);
    expect(topAt([], 1, 0)).toBe(0);
  });
});

describe("mirroredScrollTop", () => {
  it("brings a scroll position to the same source line", () => {
    expect(mirroredScrollTop(scroller(30), raw, scroller(0), rendered)).toBe(40);
  });

  it("shares the scroll ratio when a view has no lines to line up", () => {
    const from = scroller(150, 300);
    const to = scroller(0, 600);
    expect(mirroredScrollTop(from, [], to, rendered)).toBe(300);
    expect(mirroredScrollTop(from, raw, to, [])).toBe(300);
    expect(mirroredScrollTop(scroller(50), [], scroller(0), [])).toBe(0);
  });
});

describe("useScrollSync", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // jsdom lays nothing out: every element sits at the top its `data-top` names,
  // reported in viewport coordinates (it rises as its scroll box scrolls).
  function layout(firstBlockTop = 10) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const scroller = this.parentElement?.closest<HTMLElement>(
          "[data-testid]"
        );
        const offset = this.classList.contains("first-block")
          ? firstBlockTop
          : Number(this.getAttribute("data-top") ?? 0);
        return { top: offset - (scroller?.scrollTop ?? 0) } as DOMRect;
      }
    );
  }

  /** jsdom has no ResizeObserver: collect them so the test can report a reflow. */
  function trackReflows() {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    return () => act(() => callbacks.forEach((callback) => callback()));
  }

  function Paired() {
    const left = useRef<HTMLDivElement>(null);
    const leftContent = useRef<HTMLDivElement>(null);
    const right = useRef<HTMLDivElement>(null);
    const rightContent = useRef<HTMLDivElement>(null);
    useScrollSync(
      { scroll: left, content: leftContent },
      { scroll: right, content: rightContent },
      []
    );
    return (
      <>
        <div ref={left} data-testid="left">
          <div ref={leftContent}>
            <div data-source-line="1" data-top="0" />
            <div data-source-line="2" data-top="20" />
            <div data-source-line="3" data-top="40" />
          </div>
        </div>
        <div ref={right} data-testid="right">
          <div ref={rightContent}>
            <p className="first-block" data-source-line="1" data-top="10" />
            <p data-source-line="3" data-top="50" />
          </div>
        </div>
      </>
    );
  }

  it("keeps two views of a file on the same line, whichever the user scrolls", () => {
    layout();
    render(<Paired />);
    const left = screen.getByTestId("left");
    const right = screen.getByTestId("right");

    // A newly paired view lines up from the leader: its first block is 10px down.
    expect(right.scrollTop).toBe(10);

    left.scrollTop = 30;
    fireEvent.scroll(left);
    // Halfway from line 2 to 3 is three quarters through the right view's first block.
    expect(right.scrollTop).toBe(40);

    // The browser reporting that move is not the user scrolling.
    fireEvent.scroll(right);
    expect(left.scrollTop).toBe(30);

    right.scrollTop = 50;
    fireEvent.scroll(right);
    expect(left.scrollTop).toBe(40);
  });

  it("does not mistake the user's scroll for the browser reporting a line-up", () => {
    // Layout arithmetic lands the first line-up a hair off a whole pixel.
    layout(10.000000000000002);
    const reflow = trackReflows();
    render(<Paired />);
    const left = screen.getByTestId("left");
    const right = screen.getByTestId("right");
    expect(right.scrollTop).toBe(10.000000000000002);

    // The browser reports the line-up, then content reflows and the pair lines
    // up again — to the very same place, so nothing is written.
    fireEvent.scroll(right);
    reflow();
    expect(right.scrollTop).toBe(10.000000000000002);

    right.scrollTop = 50;
    fireEvent.scroll(right);
    expect(left.scrollTop).toBe(40);
  });

  it("lines up again from the side the user scrolled last when content reflows", () => {
    layout();
    const reflow = trackReflows();
    render(<Paired />);
    const left = screen.getByTestId("left");
    const right = screen.getByTestId("right");

    right.scrollTop = 50;
    fireEvent.scroll(right);
    expect(left.scrollTop).toBe(40);

    // The diff re-renders and loses its place; the next reflow lines it up
    // from the preview, where the user is reading, instead of the other way.
    left.scrollTop = 0;
    reflow();
    expect(left.scrollTop).toBe(40);
    expect(right.scrollTop).toBe(50);
  });
});
