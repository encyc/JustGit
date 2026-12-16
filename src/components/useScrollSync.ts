import { useLayoutEffect, useRef, type RefObject } from "react";

/** Where a source line starts, in px from the top of the scrollable content. */
export interface LineAnchor {
  line: number;
  top: number;
}

/** The share of the way from `from` to `to` that `at` is; 0 when there is no way. */
function share(at: number, from: number, to: number): number {
  return to > from ? Math.min(1, Math.max(0, (at - from) / (to - from))) : 0;
}

/** The known line after the last one starts where the content ends. */
function after(
  anchor: LineAnchor,
  next: LineAnchor | undefined,
  bottom: number
): LineAnchor {
  return next ?? { line: anchor.line + 1, top: Math.max(bottom, anchor.top) };
}

/** How far down the file a scroller is: a line number plus the fraction of the
 *  way to the next known line. */
export function positionAt(
  anchors: LineAnchor[],
  scrollTop: number,
  bottom: number
): number {
  const first = anchors[0];
  if (!first || scrollTop < first.top) return first?.line ?? 0;
  let i = 0;
  while (i + 1 < anchors.length && anchors[i + 1].top <= scrollTop) i += 1;
  const anchor = anchors[i];
  const next = after(anchor, anchors[i + 1], bottom);
  return (
    anchor.line +
    share(scrollTop, anchor.top, next.top) * (next.line - anchor.line)
  );
}

/** The scroll top that puts a file position at the top of the scroller. */
export function topAt(
  anchors: LineAnchor[],
  position: number,
  bottom: number
): number {
  const first = anchors[0];
  if (!first) return 0;
  if (position < first.line) return first.top;
  let i = 0;
  while (i + 1 < anchors.length && anchors[i + 1].line <= position) i += 1;
  const anchor = anchors[i];
  const next = after(anchor, anchors[i + 1], bottom);
  return (
    anchor.top + share(position, anchor.line, next.line) * (next.top - anchor.top)
  );
}

/** Where a scroll position of `from` lands in `to`. Without lines to line up
 *  on either side (a pretty-printed JSON, say) the scroll ratio is shared. */
export function mirroredScrollTop(
  from: HTMLElement,
  fromAnchors: LineAnchor[],
  to: HTMLElement,
  toAnchors: LineAnchor[]
): number {
  if (fromAnchors.length === 0 || toAnchors.length === 0) {
    const fromRange = from.scrollHeight - from.clientHeight;
    const toRange = to.scrollHeight - to.clientHeight;
    return fromRange > 0 ? ((from.scrollTop / fromRange) * toRange) : 0;
  }
  return topAt(
    toAnchors,
    positionAt(fromAnchors, from.scrollTop, from.scrollHeight),
    to.scrollHeight
  );
}

/** Where each `[data-source-line]` under `content` sits in `scroll`. */
function lineAnchors(
  scroll: HTMLElement,
  content: HTMLElement | null
): LineAnchor[] {
  if (!content) return [];
  const base = scroll.getBoundingClientRect().top - scroll.scrollTop;
  return Array.from(
    content.querySelectorAll<HTMLElement>("[data-source-line]"),
    (el) => ({
      line: Number(el.dataset.sourceLine),
      top: el.getBoundingClientRect().top - base,
    })
  );
}

/** A scroll box with the content it scrolls, whose lines are `[data-source-line]`. */
export interface ScrollSide {
  scroll: RefObject<HTMLElement | null>;
  content: RefObject<HTMLElement | null>;
}

/** Below this, two scroll positions are the same one; layout arithmetic is not exact. */
const SAME_PLACE = 1;

/**
 * Keeps two scrollers that show the same file on the same source line: moving
 * either moves the other. Whenever content arrives or reflows (a preview that
 * finishes loading, a zoom, a resized pane) the pair lines up again, from the
 * side the user scrolled last — `leader` until then.
 */
export function useScrollSync(
  leader: ScrollSide,
  follower: ScrollSide,
  key: unknown[]
) {
  // The move made here that the browser has not reported back yet.
  const moved = useRef<{ el: HTMLElement; top: number } | null>(null);
  const lastScrolled = useRef<HTMLElement | null>(null);
  const leaderAnchors = useRef<LineAnchor[]>([]);
  const followerAnchors = useRef<LineAnchor[]>([]);

  useLayoutEffect(() => {
    const a = leader.scroll.current;
    const b = follower.scroll.current;
    if (!a || !b) return;

    const measure = () => {
      leaderAnchors.current = lineAnchors(a, leader.content.current);
      followerAnchors.current = lineAnchors(b, follower.content.current);
    };

    const move = (
      from: HTMLElement,
      fromAnchors: LineAnchor[],
      to: HTMLElement,
      toAnchors: LineAnchor[]
    ) => {
      const top = mirroredScrollTop(from, fromAnchors, to, toAnchors);
      if (Math.abs(to.scrollTop - top) < SAME_PLACE) return;
      to.scrollTop = top;
      // Read back: the browser may have clamped it.
      moved.current = { el: to, top: to.scrollTop };
    };
    const follow =
      (
        from: HTMLElement,
        to: HTMLElement,
        fromAnchors: RefObject<LineAnchor[]>,
        toAnchors: RefObject<LineAnchor[]>
      ) =>
      () => {
        const echo = moved.current;
        moved.current = null;
        // The browser reporting a move made here is not the user scrolling.
        if (echo?.el === from && Math.abs(from.scrollTop - echo.top) < SAME_PLACE) {
          return;
        }
        lastScrolled.current = from;
        move(from, fromAnchors.current, to, toAnchors.current);
      };

    const onLeader = follow(a, b, leaderAnchors, followerAnchors);
    const onFollower = follow(b, a, followerAnchors, leaderAnchors);
    a.addEventListener("scroll", onLeader);
    b.addEventListener("scroll", onFollower);

    const lineUp = () => {
      measure();
      if (lastScrolled.current === b) {
        move(b, followerAnchors.current, a, leaderAnchors.current);
      } else {
        move(a, leaderAnchors.current, b, followerAnchors.current);
      }
    };
    lineUp();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(lineUp);
    for (const el of [a, leader.content.current, b, follower.content.current]) {
      if (el) observer?.observe(el);
    }

    return () => {
      a.removeEventListener("scroll", onLeader);
      b.removeEventListener("scroll", onFollower);
      observer?.disconnect();
      moved.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, key);
}
