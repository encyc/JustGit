/** The last path segment, ignoring trailing separators (macOS / Windows). */
export function baseName(path: string | null | undefined): string {
  if (!path) return "";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

const IMAGE_PREVIEW_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "jfif",
  "gif",
  "webp",
  "bmp",
  "avif",
  "ico",
]);

/** Paths that should load the raster preview directly in the main viewer. */
export function isImagePreviewPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const name = baseName(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot >= 0 && IMAGE_PREVIEW_EXTENSIONS.has(name.slice(dot + 1));
}
