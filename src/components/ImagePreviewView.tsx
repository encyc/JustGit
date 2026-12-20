import { useState } from "react";
import { useI18n } from "../i18n/useI18n";
import type { ImagePreview } from "../types/git";

/** A raster preview fitted to its container; zoom scales relative to that fit. */
export function ImagePreviewView({
  image,
  alt,
  zoom,
}: {
  image: ImagePreview;
  alt: string;
  zoom: number;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [baseWidth, setBaseWidth] = useState<number | null>(null);

  if (failed) {
    return (
      <div role="alert" className="p-3 text-xs text-ink-dim">
        {t("preview.imageUnavailable")}
      </div>
    );
  }

  const style =
    baseWidth !== null && zoom !== 100
      ? {
          width: `${Math.max(1, Math.round((baseWidth * zoom) / 100))}px`,
          maxWidth: "none",
          height: "auto",
        }
      : { maxWidth: "100%", height: "auto" };

  return (
    <div className={`flex ${zoom > 100 ? "justify-start" : "justify-center"}`}>
      <img
        data-testid="preview-image"
        src={image.dataUrl}
        alt={alt}
        onLoad={(event) => {
          const rendered = event.currentTarget.getBoundingClientRect().width;
          setBaseWidth(rendered || event.currentTarget.naturalWidth || null);
        }}
        onError={() => setFailed(true)}
        style={style}
        className="rounded-[3px] border border-subtle/60"
      />
    </div>
  );
}
