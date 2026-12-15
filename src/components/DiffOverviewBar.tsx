import { useRef } from "react";
import type { OverviewMarker } from "../utils/diff";

const MARKER_COLOR: Record<OverviewMarker["type"], string> = {
  add: "bg-[#73c991]",
  del: "bg-[#f14c4c]",
  change: "bg-[#e2c08d]",
};

export function DiffOverviewBar({
  totalLines,
  markers,
  scrollTop,
  clientHeight,
  scrollHeight,
  onJumpRatio,
  title,
}: {
  totalLines: number;
  markers: OverviewMarker[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  onJumpRatio: (ratio: number) => void;
  title: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const lines = Math.max(1, totalLines);
  const contentHeight = Math.max(1, scrollHeight);
  const thumbHeightPct =
    clientHeight > 0
      ? Math.min(100, Math.max(4, (clientHeight / contentHeight) * 100))
      : 100;
  const rawTopPct =
    scrollHeight > 0 ? (scrollTop / contentHeight) * 100 : 0;
  const topPct = Math.max(0, Math.min(100 - thumbHeightPct, rawTopPct));

  const startLine = Math.min(
    lines,
    Math.max(
      1,
      Math.floor((Math.max(0, scrollTop) / contentHeight) * lines) + 1
    )
  );
  const endLine = Math.min(
    lines,
    Math.max(
      startLine,
      Math.ceil(
        ((Math.max(0, scrollTop) + Math.max(0, clientHeight)) /
          contentHeight) *
          lines
      )
    )
  );

  const jumpTo = (clientY: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const ratio = Math.max(
      0,
      Math.min(1, (clientY - rect.top) / rect.height)
    );
    onJumpRatio(ratio);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    jumpTo(e.clientY);
    const onMove = (ev: MouseEvent) => jumpTo(ev.clientY);
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={barRef}
      role="scrollbar"
      aria-orientation="vertical"
      aria-valuemin={1}
      aria-valuemax={lines}
      aria-valuenow={startLine}
      aria-valuetext={`${startLine}–${endLine} / ${lines}`}
      title={`${title} · ${startLine}–${endLine}/${lines}`}
      data-testid="diff-overview"
      onMouseDown={handleMouseDown}
      className="relative w-[18px] shrink-0 border-l border-subtle bg-canvas/80 cursor-pointer select-none"
    >
      <div
        data-testid="diff-overview-thumb"
        className="absolute left-[2px] right-[2px] z-10 rounded-[2px] bg-ink-dim/35 border border-ink-dim/40 pointer-events-none"
        style={{
          top: `${topPct}%`,
          height: `${thumbHeightPct}%`,
        }}
      />
      {markers.map((marker, i) => {
        const top = ((Math.max(1, marker.startLine) - 1) / lines) * 100;
        const height =
          ((Math.max(marker.startLine, marker.endLine) -
            Math.max(1, marker.startLine) +
            1) /
            lines) *
          100;
        return (
          <div
            key={`${marker.startLine}-${marker.endLine}-${marker.type}-${i}`}
            data-testid="diff-overview-marker"
            data-marker-type={marker.type}
            className={`absolute left-[5px] right-[5px] z-20 rounded-[1px] pointer-events-none ${MARKER_COLOR[marker.type]}`}
            style={{
              top: `${top}%`,
              height: `${height}%`,
              minHeight: 2,
            }}
          />
        );
      })}
    </div>
  );
}
