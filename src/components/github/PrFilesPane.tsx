import { useMemo, useState } from "react";
import { useGithubStore } from "../../store/useGithubStore";
import { useJustGitStore } from "../../store/useJustGitStore";
import { useI18n } from "../../i18n/useI18n";
import { splitPrDiff } from "../../utils/prDiff";
import { parseUnifiedDiff } from "../../utils/diff";
import { DiffContent } from "../DiffContent";

export function PrFilesPane({
  worktreePath: _worktreePath,
}: {
  worktreePath: string;
}) {
  const { t } = useI18n();
  const detail = useGithubStore((s) => s.detail);
  const diffText = useGithubStore((s) => s.diffText);
  const viewMode = useJustGitStore((s) => s.settings.global.diffViewMode);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const patches = useMemo(() => splitPrDiff(diffText ?? ""), [diffText]);
  const files = detail?.files ?? [];
  const currentPath = selectedPath ?? files[0]?.path ?? null;
  const patch = currentPath ? patches.get(currentPath) ?? "" : "";
  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch]);

  return (
    <div data-testid="pr-files-pane" className="flex-1 min-h-0 flex">
      <ul className="w-[220px] shrink-0 border-r border-subtle overflow-auto p-1.5 space-y-0.5">
        {files.map((file) => {
          const active = file.path === currentPath;
          return (
            <li key={file.path}>
              <button
                type="button"
                data-testid="pr-file-item"
                aria-pressed={active}
                onClick={() => setSelectedPath(file.path)}
                className={`w-full flex items-center justify-between gap-1 rounded-[2px] px-1.5 py-1 text-[11px] text-left transition cursor-pointer ${
                  active
                    ? "bg-surface text-ink"
                    : "text-ink-muted hover:text-ink hover:bg-surface/60"
                }`}
              >
                <span className="truncate font-mono">{file.path}</span>
                <span className="shrink-0 text-[10px] text-ink-dim font-mono">
                  +{file.additions} -{file.deletions}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex-1 min-w-0 min-h-0 overflow-auto">
        {currentPath ? (
          !parsed.isBinary && parsed.hunks.length > 0 ? (
            <DiffContent parsed={parsed} viewMode={viewMode} />
          ) : (
            <p className="p-3 text-xs text-ink-dim">{t("github.fileNoDiff")}</p>
          )
        ) : null}
      </div>
    </div>
  );
}
