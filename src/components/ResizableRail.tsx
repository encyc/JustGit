import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  PANE_WIDTHS,
  useJustGitStore,
  type PaneId,
} from "../store/useJustGitStore";

export interface WidthRange {
  min: number;
  max: number;
}

type WidthUnit = "px" | "fraction";

interface ResizableRailProps {
  /** Distinguishes the handle (`resize-<id>`) when several rails share a side. */
  id: string;
  /** The side of its container the rail sits on; the handle is on its inner edge. */
  side: "left" | "right";
  /** In px, or as a share of the container's width when `unit` is "fraction". */
  width: number;
  unit?: WidthUnit;
  /** Limits of `width`, in its unit. */
  range: WidthRange;
  /** What the other panes of the container keep, in the width's unit. */
  minRemaining?: number;
  /** Other fixed panes of the container, in the width's unit. */
  reserved?: number;
  /** What a double-click on the handle brings the rail back to. */
  defaultWidth: number;
  onResize: (width: number) => void;
  label: string;
  /** Positions the rail in its container; it must be positioned for the handle. */
  className?: string;
  children: ReactNode;
}

/** Room the rest of the container keeps unless the caller names another. */
const DEFAULT_ROOM = 480;
const KEY_STEP = 16;

/**
 * A pane whose inner edge drags to resize. The drag only writes to the DOM so
 * nothing re-renders per pointer move; `onResize` fires once, on release.
 */
export function ResizableRail({
  id,
  side,
  width,
  unit = "px",
  range,
  minRemaining = DEFAULT_ROOM,
  reserved = 0,
  defaultWidth,
  onResize,
  label,
  className = "",
  children,
}: ResizableRailProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(width);
  widthRef.current = width;
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    applied: number;
  } | null>(null);

  useEffect(() => () => document.body.classList.remove("is-resizing"), []);

  const relative = unit === "fraction";

  /** The container's width in px; jsdom has no layout, so it falls back to the viewport. */
  const containerWidth = () =>
    paneRef.current?.parentElement?.clientWidth || window.innerWidth;
  /** Pointer travel in px, as a change of `width`. */
  const toWidth = (px: number) => (relative ? px / containerWidth() : px);
  const cssWidth = (value: number) =>
    relative ? `${Number((value * 100).toFixed(4))}%` : `${Math.round(value)}px`;

  const limits = (): WidthRange => {
    const space = relative ? 1 : containerWidth();
    const ceiling = Math.max(
      range.min,
      Math.min(range.max, space - minRemaining - reserved)
    );
    // A pane wider than the room (the window shrank) never snaps in by itself.
    const current = dragRef.current?.startWidth ?? widthRef.current;
    return { min: range.min, max: Math.max(ceiling, current) };
  };

  const apply = (next: number) => {
    const { min, max } = limits();
    const clamped = Math.min(max, Math.max(min, next));
    if (paneRef.current) paneRef.current.style.width = cssWidth(clamped);
    if (dragRef.current) dragRef.current.applied = clamped;
    return clamped;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current) return;
    e.preventDefault();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: widthRef.current,
      applied: widthRef.current,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    document.body.classList.add("is-resizing");
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const px = side === "left" ? e.clientX - drag.startX : drag.startX - e.clientX;
    apply(drag.startWidth + toWidth(px));
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    document.body.classList.remove("is-resizing");
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onResize(drag.applied);
  };

  const onDoubleClick = () => onResize(apply(defaultWidth));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    onResize(apply(width + toWidth(e.key === grow ? step : -step)));
  };

  // Fractions read as percentages; px widths read as they are.
  const aria = (value: number) => (relative ? Math.round(value * 100) : value);

  return (
    <div
      ref={paneRef}
      className={`shrink-0 min-w-0 flex flex-col ${className}`}
      style={{ width: cssWidth(width) }}
    >
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={aria(range.min)}
        aria-valuemax={aria(range.max)}
        aria-valuenow={aria(width)}
        tabIndex={0}
        data-testid={`resize-${id}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        className={`group absolute top-0 bottom-0 z-20 w-2 touch-none cursor-col-resize ${
          side === "left" ? "-right-1" : "-left-1"
        }`}
      >
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-transparent group-hover:bg-accent group-focus-visible:bg-accent group-active:bg-accent" />
      </div>
    </div>
  );
}

/** The rail props that bind it to the remembered width of a pane. */
export function usePaneWidth(id: PaneId) {
  const { min, max, default: defaultWidth, unit, room } = PANE_WIDTHS[id];
  const width = useJustGitStore((s) => s.paneWidths[id]);
  return {
    width,
    unit,
    range: { min, max },
    minRemaining: room,
    defaultWidth,
    onResize: (next: number) => useJustGitStore.getState().setPaneWidth(id, next),
  };
}
