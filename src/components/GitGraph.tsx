import { useEffect, useMemo, useState } from "react";
import { GitCommitHorizontal, X } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { InlineDetailsPanel } from "./InlineDetailsPanel";

export const LANE_COLORS = [
  "#38BDF8",
  "#A78BFA",
  "#34D399",
  "#F59E0B",
  "#F472B6",
  "#2DD4BF",
];

export const ROW_HEIGHT = 34;
export const LANE_SPACING = 16;
export const EXPANDED_HEIGHT = 264;
const BRANCH_COL_WIDTH = 132;
const WIP_KEY = "__wip__";

export interface LayoutInput {
  hash: string;
  parents: string[];
}

export interface GraphLayout {
  nodeLanes: number[];
  edges: {
    fromRow: number;
    fromLane: number;
    toLane: number;
  }[];
  passThroughs: {
    row: number;
    lane: number;
  }[];
  maxLanes: number;
}

/**
 * 多泳道布局：按父母关系动态维护活跃泳道数组。
 * 第一父提交延续当前泳道；额外父提交分配空闲泳道。
 */
export function computeGraphLayout(rows: LayoutInput[]): GraphLayout {
  let lanes: (string | null)[] = [];
  const nodeLanes: number[] = [];
  const edges: GraphLayout["edges"] = [];
  const passThroughs: GraphLayout["passThroughs"] = [];
  let maxLanes = 0;

  rows.forEach((row, rowIndex) => {
    const lanesBefore = [...lanes];
    let lane = lanesBefore.indexOf(row.hash);
    if (lane === -1) {
      const free = lanesBefore.findIndex((l) => l === null);
      if (free === -1) {
        lane = lanesBefore.length;
        lanesBefore.push(row.hash);
      } else {
        lane = free;
        lanesBefore[free] = row.hash;
      }
    }
    nodeLanes.push(lane);

    const nextLanes = [...lanesBefore];
    nextLanes[lane] = null;

    row.parents.forEach((parent, parentIndex) => {
      let target = nextLanes.indexOf(parent);
      if (target === -1) {
        if (parentIndex === 0 && nextLanes[lane] === null) {
          nextLanes[lane] = parent;
          target = lane;
        } else {
          target = nextLanes.findIndex((l) => l === null);
          if (target === -1) {
            target = nextLanes.length;
            nextLanes.push(parent);
          } else {
            nextLanes[target] = parent;
          }
        }
      }
      edges.push({ fromRow: rowIndex, fromLane: lane, toLane: target });
    });

    const width = Math.max(lanesBefore.length, nextLanes.length);
    for (let j = 0; j < width; j++) {
      if (j === lane) continue;
      const before = lanesBefore[j] ?? null;
      if (before !== null && nextLanes[j] === before) {
        passThroughs.push({ row: rowIndex, lane: j });
      }
    }

    lanes = nextLanes;
    maxLanes = Math.max(maxLanes, nextLanes.length, lane + 1);
  });

  return { nodeLanes, edges, passThroughs, maxLanes };
}

interface DisplayRow {
  key: string;
  kind: "wip" | "virtual" | "commit";
  hash?: string;
  shortHash?: string;
  message: string;
  author: string;
  date: string;
  refs: string[];
  parents: string[];
  layoutIndex?: number;
}

function laneColor(lane: number): string {
  return LANE_COLORS[((lane % LANE_COLORS.length) + LANE_COLORS.length) % LANE_COLORS.length];
}

export function GitGraph() {
  const {
    snapshot,
    simulation,
    selectedTarget,
    selectTarget,
    focusedBranch,
    setFocusedBranch,
  } = useJustGitStore();
  const { t } = useI18n();
  const [showPreview, setShowPreview] = useState(true);
  const [expandedKey, setExpandedKey] = useState<string | null>(() =>
    selectedTarget.type === "wip" ? WIP_KEY : selectedTarget.hash
  );

  useEffect(() => {
    setExpandedKey(selectedTarget.type === "wip" ? WIP_KEY : selectedTarget.hash);
  }, [selectedTarget]);

  const realCommits = snapshot?.commits ?? [];
  const activeFiles = snapshot?.activeStatus.files ?? [];
  const hasWip = activeFiles.length > 0;
  const headOid = snapshot?.activeStatus.headOid ?? null;

  const virtualCommits = useMemo(
    () => (showPreview ? [...(simulation?.virtualCommits ?? [])].reverse() : []),
    [showPreview, simulation?.virtualCommits]
  );

  const layoutInputs: LayoutInput[] = useMemo(
    () => [
      ...virtualCommits.map((v) => ({ hash: v.hash, parents: v.parents })),
      ...realCommits.map((c) => ({ hash: c.hash, parents: c.parents })),
    ],
    [virtualCommits, realCommits]
  );

  const layout = useMemo(() => computeGraphLayout(layoutInputs), [layoutInputs]);

  const layoutRows: DisplayRow[] = useMemo(() => {
    const virtualRows: DisplayRow[] = virtualCommits.map((v) => ({
      key: `v-${v.hash}`,
      kind: "virtual",
      hash: v.hash,
      shortHash: v.shortHash,
      message: v.message,
      author: t("graph.previewAuthor"),
      date: t("graph.previewDate"),
      refs: [t("graph.previewRef", { branch: v.branch })],
      parents: v.parents,
    }));
    const realRows: DisplayRow[] = realCommits.map((c) => ({
      key: c.hash,
      kind: "commit",
      hash: c.hash,
      shortHash: c.shortHash,
      message: c.message,
      author: c.author,
      date: c.date,
      refs: c.refs,
      parents: c.parents,
    }));
    return [...virtualRows, ...realRows].map((row, idx) => ({
      ...row,
      layoutIndex: idx,
    }));
  }, [virtualCommits, realCommits, t]);

  const displayRows: DisplayRow[] = useMemo(() => {
    const wip: DisplayRow[] = hasWip
      ? [
          {
            key: WIP_KEY,
            kind: "wip",
            message: t("graph.wipSummary", { count: activeFiles.length }),
            author: "",
            date: "",
            refs: [t("graph.wip")],
            parents: [],
          },
        ]
      : [];
    return [...wip, ...layoutRows];
  }, [hasWip, activeFiles.length, layoutRows, t]);

  const reachable = useMemo(() => {
    if (!focusedBranch) return null;
    const branch = snapshot?.branches.find((b) => b.name === focusedBranch);
    if (!branch) return null;
    const parentMap = new Map(realCommits.map((c) => [c.hash, c.parents]));
    const visited = new Set<string>();
    const stack = [branch.headOid];
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (visited.has(current)) continue;
      visited.add(current);
      const parents = parentMap.get(current) ?? [];
      for (const parent of parents) {
        if (!visited.has(parent)) stack.push(parent);
      }
    }
    return visited;
  }, [focusedBranch, snapshot?.branches, realCommits]);

  const laneCount = Math.max(layout.maxLanes, 1);
  const svgWidth = Math.max(56, laneCount * LANE_SPACING + 24);
  const offset = hasWip ? 1 : 0;
  const laneX = (lane: number) => 14 + lane * LANE_SPACING;

  const rowHeights = displayRows.map(
    (row) => ROW_HEIGHT + (expandedKey === row.key ? EXPANDED_HEIGHT : 0)
  );
  const rowTops: number[] = [];
  let runningTop = 0;
  for (const height of rowHeights) {
    rowTops.push(runningTop);
    runningTop += height;
  }
  const totalHeight = runningTop;
  const centerY = (displayIndex: number) =>
    rowTops[displayIndex] + ROW_HEIGHT / 2;

  const headLayoutIndex = layoutRows.findIndex(
    (r) => r.kind === "commit" && r.hash === headOid
  );
  const headLane =
    headLayoutIndex >= 0
      ? layout.nodeLanes[headLayoutIndex]
      : (layout.nodeLanes[0] ?? 0);
  const headDisplayIndex = headLayoutIndex >= 0 ? headLayoutIndex + offset : offset;

  const handleRowClick = (row: DisplayRow) => {
    if (row.kind === "virtual") return;
    if (expandedKey === row.key) {
      setExpandedKey(null);
      return;
    }
    if (row.kind === "wip") {
      setExpandedKey(WIP_KEY);
      selectTarget({ type: "wip" });
    } else if (row.hash) {
      setExpandedKey(row.hash);
      selectTarget({ type: "commit", hash: row.hash });
    }
  };

  return (
    <div className="flex flex-col h-full min-w-0 bg-canvas">
      <div className="h-8 px-3 border-b border-subtle bg-surface/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-xs text-ink-muted min-w-0">
          <GitCommitHorizontal className="w-3.5 h-3.5 text-lane-0 shrink-0" />
          <span className="font-medium text-ink shrink-0">
            {t("graph.title")}
          </span>
          {virtualCommits.length > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-preview/15 text-preview text-[10px] border border-preview/40 shrink-0">
              {t("graph.previewBadge", { count: virtualCommits.length })}
            </span>
          )}
          {focusedBranch && (
            <span className="px-1.5 py-0.5 rounded bg-wip/10 text-wip text-[10px] border border-wip/40 flex items-center gap-1 min-w-0">
              <span className="truncate">
                {t("graph.focusChip", { branch: focusedBranch })}
              </span>
              <button
                onClick={() => setFocusedBranch(null)}
                title={t("graph.clearFocus")}
                aria-label={t("graph.clearFocus")}
                className="hover:text-ink cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 bg-canvas p-0.5 rounded-md border border-subtle text-[11px] shrink-0">
          <button
            onClick={() => setShowPreview(false)}
            className={`px-2 py-0.5 rounded transition cursor-pointer ${
              !showPreview
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {t("graph.before")}
          </button>
          <button
            onClick={() => setShowPreview(true)}
            className={`px-2 py-0.5 rounded transition cursor-pointer ${
              showPreview
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {t("graph.after")}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {displayRows.length === 0 ? (
          <div className="text-xs text-ink-dim text-center py-12">
            {t("graph.empty")}
          </div>
        ) : (
          <div
            className="relative"
            style={{ minWidth: BRANCH_COL_WIDTH + svgWidth + 96 }}
          >
            <div className="relative" style={{ height: totalHeight }}>
              {displayRows.map((row, displayIndex) => {
                const selected =
                  row.kind === "wip"
                    ? selectedTarget.type === "wip"
                    : row.kind === "commit" &&
                      selectedTarget.type === "commit" &&
                      selectedTarget.hash === row.hash;
                const nodeLane =
                  row.layoutIndex !== undefined
                    ? layout.nodeLanes[row.layoutIndex]
                    : headLane;
                const color =
                  row.kind === "wip"
                    ? "#F59E0B"
                    : row.kind === "virtual"
                      ? "#818CF8"
                      : laneColor(nodeLane ?? 0);
                const expanded = expandedKey === row.key;
                const dimmed =
                  row.kind === "commit" &&
                  reachable !== null &&
                  !reachable.has(row.hash ?? "");
                return (
                  <div
                    key={row.key}
                    className="absolute left-0 right-0"
                    style={{
                      top: rowTops[displayIndex],
                      height: rowHeights[displayIndex],
                    }}
                  >
                    <div
                      data-testid={
                        row.kind === "virtual"
                          ? "virtual-commit-node"
                          : row.kind === "wip"
                            ? "wip-row"
                            : "real-commit-node"
                      }
                      onClick={() => handleRowClick(row)}
                      className={`flex items-center overflow-hidden transition-colors ${
                        row.kind === "virtual"
                          ? "cursor-default"
                          : "cursor-pointer"
                      } ${dimmed ? "opacity-35" : ""} ${
                        selected
                          ? "bg-elevated"
                          : row.kind === "wip"
                            ? "bg-wip/[0.06] hover:bg-wip/[0.1]"
                            : row.kind === "virtual"
                              ? "bg-preview/[0.04]"
                              : "hover:bg-elevated/50"
                      }`}
                      style={{ height: ROW_HEIGHT }}
                    >
                      <div
                        className="shrink-0 px-2 flex items-center gap-1 overflow-hidden"
                        style={{ width: BRANCH_COL_WIDTH }}
                      >
                        {row.refs.slice(0, 2).map((ref) => {
                          const label =
                            row.kind === "commit"
                              ? ref.replace(/^HEAD -> /, "")
                              : ref;
                          return (
                            <span
                              key={ref}
                              title={ref}
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono truncate max-w-[112px] border"
                              style={{
                                color,
                                borderColor: `${color}66`,
                                backgroundColor: `${color}1A`,
                                borderStyle:
                                  row.kind === "virtual" ? "dashed" : "solid",
                              }}
                            >
                              {label}
                            </span>
                          );
                        })}
                      </div>

                      <div
                        className="shrink-0 h-full"
                        style={{ width: svgWidth }}
                      />

                      <div className="flex-1 min-w-0 flex items-center justify-between gap-3 pr-3">
                        <div className="min-w-0 flex items-center gap-2">
                          <span
                            className={`truncate text-xs ${
                              row.kind === "virtual"
                                ? "text-preview"
                                : row.kind === "wip"
                                  ? "text-wip"
                                  : "text-ink"
                            }`}
                          >
                            {row.message}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 text-[11px]">
                          {row.shortHash && (
                            <span className="font-mono text-ink-dim">
                              {row.shortHash}
                            </span>
                          )}
                          {row.author && (
                            <span className="text-ink-muted max-w-[96px] truncate">
                              {row.author}
                            </span>
                          )}
                          {row.date && row.kind === "commit" && (
                            <span
                              className="text-ink-dim hidden xl:inline max-w-[120px] truncate"
                              title={row.date}
                            >
                              {row.date.slice(0, 16).replace("T", " ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {expanded && (
                      <div
                        style={{ height: EXPANDED_HEIGHT }}
                        className="overflow-y-auto"
                      >
                        <InlineDetailsPanel
                          target={
                            row.kind === "wip"
                              ? { type: "wip" }
                              : { type: "commit", hash: row.hash ?? "" }
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              <svg
                className="absolute top-0 pointer-events-none overflow-visible"
                style={{
                  left: BRANCH_COL_WIDTH,
                  width: svgWidth,
                  height: totalHeight,
                }}
                width={svgWidth}
                height={totalHeight}
                aria-hidden="true"
              >
                {layout.passThroughs.map((pt, i) => {
                  const display = pt.row + offset;
                  const y = centerY(display);
                  const nextY =
                    display + 1 < displayRows.length
                      ? centerY(display + 1)
                      : y + ROW_HEIGHT / 2;
                  return (
                    <line
                      key={`pass-${i}`}
                      x1={laneX(pt.lane)}
                      y1={y}
                      x2={laneX(pt.lane)}
                      y2={nextY}
                      stroke={laneColor(pt.lane)}
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                  );
                })}

                {layout.edges.map((edge, i) => {
                  const fromDisplay = edge.fromRow + offset;
                  const fromY = centerY(fromDisplay);
                  const x1 = laneX(edge.fromLane);
                  const x2 = laneX(edge.toLane);
                  const isVirtualEdge =
                    layoutRows[edge.fromRow]?.kind === "virtual";
                  const stroke = isVirtualEdge
                    ? "#818CF8"
                    : laneColor(edge.fromLane);
                  const dash = isVirtualEdge ? "5 4" : undefined;
                  const fromExpanded =
                    displayRows[fromDisplay]?.key === expandedKey;
                  const toDisplay = fromDisplay + (fromExpanded ? 2 : 1);

                  if (toDisplay >= displayRows.length) {
                    return (
                      <line
                        key={`edge-${i}`}
                        x1={x1}
                        y1={fromY}
                        x2={x1}
                        y2={fromY + ROW_HEIGHT / 2}
                        stroke={stroke}
                        strokeWidth={2}
                        strokeDasharray={dash}
                        strokeLinecap="round"
                      />
                    );
                  }

                  const toY = centerY(toDisplay);
                  if (x1 === x2) {
                    return (
                      <line
                        key={`edge-${i}`}
                        data-testid="graph-edge"
                        x1={x1}
                        y1={fromY}
                        x2={x2}
                        y2={toY}
                        stroke={stroke}
                        strokeWidth={2}
                        strokeDasharray={dash}
                        strokeLinecap="round"
                      />
                    );
                  }

                  const yMid = (fromY + toY) / 2;
                  return (
                    <path
                      key={`edge-${i}`}
                      data-testid="graph-curve"
                      d={`M ${x1} ${fromY} C ${x1} ${yMid} ${x2} ${yMid} ${x2} ${toY}`}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={2}
                      strokeDasharray={dash}
                      strokeLinecap="round"
                    />
                  );
                })}

                {hasWip && headLayoutIndex >= 0 && (
                  <line
                    x1={laneX(headLane)}
                    y1={centerY(0)}
                    x2={laneX(headLane)}
                    y2={centerY(headDisplayIndex)}
                    stroke="#F59E0B"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                )}

                {layoutRows.map((row) => {
                  const displayIndex = (row.layoutIndex ?? 0) + offset;
                  const lane = layout.nodeLanes[row.layoutIndex ?? 0] ?? 0;
                  const cx = laneX(lane);
                  const cy = centerY(displayIndex);
                  if (row.kind === "virtual") {
                    return (
                      <circle
                        key={`node-${row.key}`}
                        cx={cx}
                        cy={cy}
                        r={4.5}
                        fill="var(--bg-canvas)"
                        stroke="#818CF8"
                        strokeWidth={2}
                        strokeDasharray="3 2"
                      />
                    );
                  }
                  const color = laneColor(lane);
                  const isHead = row.hash === headOid;
                  return (
                    <g key={`node-${row.key}`}>
                      {isHead && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={7}
                          fill="none"
                          stroke={color}
                          strokeWidth={1}
                          opacity={0.5}
                        />
                      )}
                      <circle cx={cx} cy={cy} r={4.5} fill={color} />
                    </g>
                  );
                })}

                {hasWip && (
                  <circle
                    cx={laneX(headLane)}
                    cy={centerY(0)}
                    r={4.5}
                    fill="var(--bg-canvas)"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    strokeDasharray="3 2"
                  />
                )}
              </svg>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
