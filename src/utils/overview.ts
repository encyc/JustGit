import type { OverviewMarkerType } from "./diff";

/**
 * One rendered diff row measured in the scroll container's pixel space.
 * `kind` is null for non-change rows (context lines, hunk headers) and
 * `newLine` is null when the row has no new-file line number.
 */
export interface OverviewRowMeasure {
  top: number;
  height: number;
  kind: OverviewMarkerType | null;
  newLine: number | null;
}

/** A change band positioned in percentages of the rendered content height. */
export interface OverviewBand {
  topPct: number;
  heightPct: number;
  type: OverviewMarkerType;
}

/**
 * Group consecutive change rows into bands and express them as percentages
 * of the rendered content height, so markers, the scroll thumb and click-to-
 * jump all share one coordinate system.
 */
export function buildOverviewBands(
  rows: OverviewRowMeasure[],
  contentHeight: number
): OverviewBand[] {
  if (contentHeight <= 0) return [];
  const bands: OverviewBand[] = [];
  let group: { top: number; bottom: number; add: boolean; del: boolean } | null =
    null;

  const flush = () => {
    if (!group) return;
    const type: OverviewMarkerType =
      group.add && group.del ? "change" : group.add ? "add" : "del";
    bands.push({
      topPct: (group.top / contentHeight) * 100,
      heightPct: ((group.bottom - group.top) / contentHeight) * 100,
      type,
    });
    group = null;
  };

  for (const row of rows) {
    if (!row.kind) {
      flush();
      continue;
    }
    if (!group) {
      group = {
        top: row.top,
        bottom: row.top + row.height,
        add: row.kind === "add" || row.kind === "change",
        del: row.kind === "del" || row.kind === "change",
      };
    } else {
      group.bottom = row.top + row.height;
      if (row.kind === "add") group.add = true;
      else if (row.kind === "del") group.del = true;
      else {
        group.add = true;
        group.del = true;
      }
    }
  }
  flush();
  return bands;
}

/** First and last new-file line intersecting the viewport, if any. */
export function visibleLineRange(
  rows: OverviewRowMeasure[],
  scrollTop: number,
  clientHeight: number
): { start: number; end: number } | null {
  let start: number | null = null;
  let end: number | null = null;
  const viewportBottom = scrollTop + clientHeight;
  for (const row of rows) {
    if (row.newLine == null) continue;
    const bottom = row.top + row.height;
    if (bottom <= scrollTop || row.top >= viewportBottom) continue;
    start = start == null ? row.newLine : Math.min(start, row.newLine);
    end = end == null ? row.newLine : Math.max(end, row.newLine);
  }
  return start == null || end == null ? null : { start, end };
}
