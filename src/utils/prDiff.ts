const DIFF_HEADER = /^diff --git a\/(.+) b\/(.+)$/;

/**
 * Split a multi-file `gh pr diff` patch into per-file patches keyed by the
 * `b/` path. Duplicate paths keep their first segment.
 */
export function splitPrDiff(patch: string): Map<string, string> {
  const result = new Map<string, string>();
  if (!patch) return result;
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  let currentPath: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentPath && buffer.length > 0 && !result.has(currentPath)) {
      result.set(currentPath, buffer.join("\n"));
    }
    buffer = [];
  };

  for (const line of lines) {
    const match = DIFF_HEADER.exec(line);
    if (match) {
      flush();
      currentPath = match[2];
      buffer.push(line);
    } else if (currentPath) {
      buffer.push(line);
    }
  }
  flush();
  return result;
}
