import { useRef } from "react";
import type { OverviewBand } from "../utils/overview";

const MARKER_COLOR: Record<OverviewBand["type"], string> = {
  add: "bg-[#73c991]",
  del: "bg-[#f14c4c]",
  change: "bg-[#e2c08d]",
};

export function DiffOverviewBar({
  markers,
  scrollTop,
  clientHeight,
  scrollHeight,
  visibleLines,
  onJumpRatio,
  title,
}: {
  markers: OverviewBand[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  visibleLines: { start: number; end: number } | null;
  onJumpRatio: (ratio: number) => void;
  title: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const contentHeight = Math.max(1, scrollHeight);
  const thumbHeightPct =
    clientHeight > 0
      ? Math.min(100, Math.max(4, (clientHeight / contentHeight) * 100))
      : 100;
  const rawTopPct = scrollHeight > 0 ? (scrollTop / contentHeight) * 100 : 0;
  const topPct = Math.max(0, Math.min(100 - thumbHeightPct, rawTopPct));
  const progressPct = Math.round(Math.max(0, Math.min(100, rawTopPct)));
  const linesText = visibleLines
    ? `${visibleLines.start}\u2013${visibleLines.end}`
    : "";

  const jumpTo = (clientY: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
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
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progressPct}
      aria-valuetext={linesText}
      title={linesText ? `${title} \u00b7 ${linesText}` : title}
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
      {markers.map((marker, i) => (
        <div
          key={`${marker.topPct}-${marker.heightPct}-${marker.type}-${i}`}
          data-testid="diff-overview-marker"
          data-marker-type={marker.type}
          className={`absolute left-[5px] right-[5px] z-20 rounded-[1px] pointer-events-none ${MARKER_COLOR[marker.type]}`}
          style={{
            top: `${marker.topPct}%`,
            height: `${marker.heightPct}%`,
            minHeight: 2,
          }}
        />
      ))}
    </div>
  );
}
