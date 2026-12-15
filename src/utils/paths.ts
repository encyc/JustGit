/** The last path segment, ignoring trailing separators (macOS / Windows). */
export function baseName(path: string | null | undefined): string {
  if (!path) return "";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}
