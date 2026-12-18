import { useCallback, useRef, useState } from "react";
import { ChangesSection } from "./ChangesSection";
import { GitGraph } from "./GitGraph";

const SPLIT_STORAGE_KEY = "justgit:sidebar-split-ratio";
const DEFAULT_RATIO = 0.46;
const MIN_RATIO = 0.22;
const MAX_RATIO = 0.78;

function loadSplitRatio(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SPLIT_STORAGE_KEY);
    if (!raw) return DEFAULT_RATIO;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= MIN_RATIO && n <= MAX_RATIO) return n;
  } catch {
    // ignore storage errors in test environments
  }
  return DEFAULT_RATIO;
}

function saveSplitRatio(ratio: number) {
  try {
    globalThis.localStorage?.setItem(SPLIT_STORAGE_KEY, String(ratio));
  } catch {
    // ignore storage errors in test environments
  }
}

export interface SidebarProps {
  onOpenBranchCreate?: (startPoint?: string) => void;
  onOpenCherryPick?: (commits?: string[], sourceBranch?: string) => void;
  onOpenReset?: (hash: string) => void;
  onOpenFileHistory?: (path: string) => void;
  onOpenCompare?: (base: string, head: string) => void;
}

export function Sidebar({
  onOpenBranchCreate,
  onOpenCherryPick,
  onOpenReset,
  onOpenFileHistory,
  onOpenCompare,
}: SidebarProps = {}) {
  const containerRef = useRef<HTMLElement>(null);
  const [ratio, setRatio] = useState<number>(loadSplitRatio);
  const [dragging, setDragging] = useState(false);

  const onStartDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const container = containerRef.current;
      if (!container) return;
      e.preventDefault();
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;

      setDragging(true);
      document.body.classList.add("is-resizing-row");
      let latest = ratio;

      const onMove = (ev: PointerEvent) => {
        const next = (ev.clientY - rect.top) / rect.height;
        latest = Math.min(MAX_RATIO, Math.max(MIN_RATIO, next));
        setRatio(latest);
      };

      const onUp = () => {
        setDragging(false);
        document.body.classList.remove("is-resizing-row");
        saveSplitRatio(latest);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [ratio],
  );

  return (
    <aside
      ref={containerRef}
      data-testid="source-control-sidebar"
      className="bg-app flex flex-col h-full min-w-0 px-1.5 pb-1.5 select-none"
    >
      {/* Top half: Changes (staged / unstaged + commit box) */}
      <div
        data-testid="sidebar-changes-pane"
        style={{ height: `${(ratio * 100).toFixed(2)}%` }}
        className="min-h-0 flex flex-col rounded-[10px] bg-surface/80 border border-subtle overflow-hidden"
      >
        <div className="flex-1 min-h-0 overflow-y-auto">
          <ChangesSection onOpenFileHistory={onOpenFileHistory} />
        </div>
      </div>

      {/* Horizontal drag splitter */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize changes and graph"
        data-testid="sidebar-split-handle"
        onPointerDown={onStartDrag}
        onDoubleClick={() => {
          setRatio(DEFAULT_RATIO);
          saveSplitRatio(DEFAULT_RATIO);
        }}
        className="group h-[8px] shrink-0 flex items-center justify-center cursor-row-resize"
      >
        <div
          className={`h-[2px] w-10 rounded-full transition-colors ${
            dragging ? "bg-accent w-16" : "bg-subtle group-hover:bg-accent/70 group-hover:w-14"
          }`}
        />
      </div>

      {/* Bottom half: Git Graph */}
      <div
        data-testid="sidebar-graph-pane"
        className="flex-1 min-h-0 flex flex-col rounded-[10px] bg-surface/80 border border-subtle overflow-hidden"
      >
        <div className="flex-1 min-h-0 overflow-y-auto">
          <GitGraph
            onOpenBranchCreate={onOpenBranchCreate}
            onOpenCherryPick={onOpenCherryPick}
            onOpenReset={onOpenReset}
            onOpenFileHistory={onOpenFileHistory}
            onOpenCompare={onOpenCompare}
          />
        </div>
      </div>
    </aside>
  );
}
