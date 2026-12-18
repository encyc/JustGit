/** Scrolling helpers for jumping between the changed blocks ("hunks") of a diff. */

/** The scrollTop that puts a hunk in the middle of the viewport, clamped to the scrollable range. */
export function centeredScrollTop(
  hunkTop: number,
  hunkHeight: number,
  clientHeight: number,
  scrollHeight: number,
): number {
  // Bad layout numbers (hidden pane, incomplete test doubles) must not turn
  // into a NaN scrollTop, which browsers and jsdom carry around forever.
  const finite = (value: number) => (Number.isFinite(value) ? value : 0);
  const top = finite(hunkTop);
  const height = finite(hunkHeight);
  const client = finite(clientHeight);
  const total = finite(scrollHeight);
  const max = Math.max(0, total - client);
  const centered = top - Math.max(0, client - height) / 2;
  return Math.min(max, Math.max(0, centered));
}

/**
 * Which hunk the reader is on: the last one that has reached the middle of
 * the viewport. At the very top or very bottom the first / last hunk wins, so
 * a hunk that cannot be centred still counts as reached.
 */
export function activeHunkAt(
  tops: number[],
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): number {
  if (tops.length === 0) return 0;
  if (scrollTop <= 0) return 0;
  if (scrollTop >= Math.max(0, scrollHeight - clientHeight) - 1) {
    return tops.length - 1;
  }
  const middle = scrollTop + clientHeight / 2;
  let active = 0;
  for (let i = 0; i < tops.length; i += 1) {
    if (tops[i] <= middle) active = i;
  }
  return active;
}
