import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  buildOverviewBands,
  visibleLineRange,
  type OverviewBand,
  type OverviewRowMeasure,
} from "../utils/overview";

export interface ScrollMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

/**
 * Measures rendered diff rows and derives the overview bars, the scroll
 * metrics and the new-file line range currently in view — all in pixels of
 * the scroll container's content.
 */
export function useDiffOverview(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  deps: unknown[]
) {
  const [metrics, setMetrics] = useState<ScrollMetrics>({
    scrollTop: 0,
    clientHeight: 0,
    scrollHeight: 0,
  });
  const [bands, setBands] = useState<OverviewBand[]>([]);
  const [visibleLines, setVisibleLines] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const rowsRef = useRef<OverviewRowMeasure[]>([]);

  const updateScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setMetrics({
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    });
    setVisibleLines(
      visibleLineRange(rowsRef.current, el.scrollTop, el.clientHeight)
    );
  }, [scrollRef]);

  const measureOverview = useCallback(() => {
    const wrapper = contentRef.current;
    if (!wrapper) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const nodes = wrapper.querySelectorAll<HTMLElement>(
      '[data-testid="diff-line"], [data-testid="diff-split-row"], .diff-line-hunk'
    );
    rowsRef.current = Array.from(nodes).map((el) => {
      const rect = el.getBoundingClientRect();
      const kind = el.dataset.kind;
      const line = el.dataset.line ? Number(el.dataset.line) : NaN;
      return {
        top: rect.top - wrapperRect.top,
        height: rect.height,
        kind:
          kind === "add" || kind === "del" || kind === "change" ? kind : null,
        newLine: Number.isFinite(line) ? line : null,
      };
    });
    setBands(buildOverviewBands(rowsRef.current, wrapperRect.height));
  }, [contentRef]);

  useEffect(() => {
    measureOverview();
    updateScrollMetrics();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measureOverview();
      updateScrollMetrics();
    });
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureOverview, updateScrollMetrics, ...deps]);

  const jumpToRatio = useCallback(
    (ratio: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const target = Math.max(
        0,
        Math.min(maxScroll, ratio * el.scrollHeight - el.clientHeight / 2)
      );
      el.scrollTop = target;
      updateScrollMetrics();
    },
    [scrollRef, updateScrollMetrics]
  );

  return { metrics, bands, visibleLines, updateScrollMetrics, jumpToRatio };
}
