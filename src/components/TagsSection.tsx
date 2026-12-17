import { useState } from "react";
import { Tag } from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import { copyText } from "../utils/clipboard";

/** Local tags: click selects the tagged commit; the menu queues push or
 *  (confirmed) deletion. Creation opens the tag modal from the header. */
export function TagsSection({
  onOpenTagCreate,
}: {
  onOpenTagCreate?: () => void;
} = {}) {
  const { snapshot, activeWorktreePath, executeNow, selectTarget } =
    useJustGitStore();
  const { t } = useI18n();
  const tags = snapshot?.tags ?? [];
  const remote = (snapshot?.remotes ?? [])[0] ?? null;
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  return (
    <div className="px-1.5 pb-1 pt-0.5 space-y-1">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-dim">
          {t("sidebar.tags")}
        </div>
        <button
          onClick={() => onOpenTagCreate?.()}
          disabled={!activeWorktreePath}
          title={t("sidebar.createTag")}
          aria-label={t("sidebar.createTagAria")}
          data-testid="tag-create-button"
          className="h-[18px] px-1.5 rounded-[2px] bg-elevated hover:bg-subtle text-[10px] text-ink cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          + {t("sidebar.createTag")}
        </button>
      </div>
      {tags.length === 0 ? (
        <p className="text-ink-dim text-[11px]">{t("sidebar.tagsEmpty")}</p>
      ) : (
        <div className="space-y-0.5">
          {tags.map((tag) => {
            const items: ContextMenuItem[] = [
              {
                id: "select-commit",
                label: t("menu.commit.view"),
                onSelect: () =>
                  selectTarget({ type: "commit", hash: tag.targetOid }),
              },
              {
                id: "push-tag",
                label: t("menu.tag.push"),
                disabled: !remote || !worktreeOk(activeWorktreePath),
                onSelect: () => {
                  if (!remote || !activeWorktreePath) return;
                  void executeNow({
                    id: crypto.randomUUID(),
                    worktreePath: activeWorktreePath,
                    kind: { type: "tagPush", remote, tag: tag.name },
                  });
                },
              },
              {
                id: "delete-tag",
                label: t("menu.tag.delete"),
                danger: true,
                disabled: !worktreeOk(activeWorktreePath),
                onSelect: () => setConfirmDelete(tag.name),
                separatorBefore: true,
              },
              {
                id: "copy-name",
                label: t("menu.copyBranchName"),
                onSelect: () => copyText(tag.name),
              },
            ];
            return (
              <div
                key={tag.name}
                data-testid="tag-row"
                onContextMenu={(e) => openContextMenu(e, items)}
                onClick={() =>
                  selectTarget({ type: "commit", hash: tag.targetOid })
                }
                className="group flex items-center justify-between gap-1.5 px-1.5 h-[20px] rounded-[2px] hover:bg-elevated cursor-pointer"
                title={`${tag.name} · ${tag.targetOid.slice(0, 7)}${
                  tag.annotated ? " (a)" : ""
                }`}
              >
                <span className="flex items-center gap-1 min-w-0">
                  <Tag
                    className={`w-3 h-3 shrink-0 ${
                      tag.annotated ? "text-wip" : "text-ink-dim"
                    }`}
                  />
                  <span className="truncate font-mono text-[11px] text-ink-muted">
                    {tag.name}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-dim">
                  {tag.targetOid.slice(0, 7)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-md w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("sidebar.tagDeleteConfirmTitle", { name: confirmDelete })}
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed break-all">
              {t("sidebar.tagDeleteConfirmBody", { name: confirmDelete })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => {
                  const name = confirmDelete;
                  setConfirmDelete(null);
                  if (!activeWorktreePath) return;
                  void executeNow({
                    id: crypto.randomUUID(),
                    worktreePath: activeWorktreePath,
                    kind: { type: "tagDelete", name },
                  });
                }}
                data-testid="confirm-tag-delete"
                className="px-3 h-7 rounded-[2px] text-xs bg-danger hover:brightness-110 text-white font-medium cursor-pointer"
              >
                {t("sidebar.tagDeleteConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function worktreeOk(path: string | null): boolean {
  return !!path;
}
